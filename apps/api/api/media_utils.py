"""Media storage for place and overnight-spot attachments.

Validation (MIME, magic bytes, size), on-disk layout
(``data_dir/uploads/{user_id}/{owner_public_id}/{filename_stored}``) and
file removal live here. Routers only resolve ownership, call ``save`` /
``path`` / ``delete`` / ``purge`` and shape responses. Callers must invoke
``delete`` / ``purge`` only after the DB commit succeeded.
"""

from __future__ import annotations

import logging
import shutil
import uuid
from pathlib import Path
from typing import Any

import anyio
from fastapi import HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from tracker_core.internal.appctx.config import AppConfig
from tracker_core.store.ids import PrefixUUID
from tracker_core.store.models import (
    OvernightSpot,
    OvernightSpotMedia,
    Place,
    PlaceMedia,
    share_link_overnight_spots,
    share_link_places,
)

logger = logging.getLogger(__name__)

MediaOwner = Place | OvernightSpot
Media = PlaceMedia | OvernightSpotMedia

CHUNK_SIZE = 1024 * 1024  # 1 MiB

ALLOWED_IMAGE_MIMES = {
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/heic",
    "image/heif",
}
ALLOWED_VIDEO_MIMES = {"video/mp4", "video/quicktime", "video/x-msvideo"}
ALLOWED_AUDIO_MIMES = {
    "audio/mpeg",
    "audio/mp3",
    "audio/wav",
    "audio/ogg",
    "audio/webm",
    "audio/x-m4a",
}
ALLOWED_MIMES = ALLOWED_IMAGE_MIMES | ALLOWED_VIDEO_MIMES | ALLOWED_AUDIO_MIMES

# MAGIC_BYTES documentation regarding known false-positive / mismatch surfaces:
# - "RIFF" (WebP, WAV, AVI) starts with 'RIFF' at offset 0. Any file within these formats matches.
#   A malicious or malformed AVI file uploaded as image/webp will pass this check due to shared RIFF header.
# - "ftyp" (HEIC, HEIF, MP4, QuickTime/MOV, M4A) starts with 'ftyp' at offset 4.
#   Since ISOBMFF containers share the same 'ftyp' signature, format-level spoofing between these types is possible.
# - "ID3" (MPEG, MP3) starts with ID3 tag signature. Naive check only detects files with optional ID3v2 tags.
MAGIC_BYTES = {
    "image/jpeg": b"\xff\xd8\xff",
    "image/png": b"\x89\x50\x4e\x47",
    "image/webp": b"RIFF",
    "image/heic": b"ftyp",
    "image/heif": b"ftyp",
    "video/mp4": b"ftyp",
    "video/quicktime": b"moov",
    "video/x-msvideo": b"RIFF",
    "audio/mpeg": b"ID3",
    "audio/mp3": b"ID3",
    "audio/wav": b"RIFF",
    "audio/ogg": b"OggS",
    "audio/webm": b"\x1aE\xdf\xa3",
    "audio/x-m4a": b"ftyp",
}


def validate_magic_bytes(content: bytes, mime_type: str) -> bool:
    """Validate file content matches claimed MIME type using magic bytes.

    NOTE on False Positives / Limits of Naive Magic Byte Validation:
    - HEIC, HEIF, MP4, and M4A all share ISOBMFF format and have 'ftyp' at offset 4.
      This function validates that 'ftyp' is present but cannot distinguish between these sub-formats.
    - WebP, WAV, and AVI share 'RIFF' headers at offset 0. Any RIFF file can pass as WebP.
    """
    magic = MAGIC_BYTES.get(mime_type)
    if not magic:
        return False
    if magic == b"ftyp":
        # ISOBMFF files (HEIC, HEIF, MP4, etc.) have 'ftyp' at offset 4.
        return len(content) > 8 and content[4:8] == b"ftyp"
    return content.startswith(magic)


async def save_upload_file(
    file: UploadFile,
    dest: Path,
    max_size: int,
    mime_type: str,
) -> int:
    """Stream ``file`` to ``dest`` in chunks while enforcing size cap.

    The first chunk is validated against ``mime_type`` magic bytes before
    anything is written. Writes run on a thread pool so the event loop is not
    blocked by large uploads.

    Args:
        file: Starlette/FastAPI upload handle.
        dest: Target path on disk.
        max_size: Maximum allowed file size in bytes.
        mime_type: Declared MIME type of the upload.

    Returns:
        Total bytes written.

    Raises:
        HTTPException: 400 for empty file or magic-byte mismatch, 413 for oversize.
    """
    first_chunk = await file.read(CHUNK_SIZE)
    if not first_chunk:
        raise HTTPException(400, "empty file")
    if not validate_magic_bytes(first_chunk, mime_type):
        raise HTTPException(400, "file content does not match declared type")

    bytes_written = len(first_chunk)
    if bytes_written > max_size:
        raise HTTPException(
            413,
            f"file too large (max {max_size // (1024 * 1024)}MB)",
        )

    with dest.open("wb") as f:
        await anyio.to_thread.run_sync(f.write, first_chunk)

        while True:
            chunk = await file.read(CHUNK_SIZE)
            if not chunk:
                break
            bytes_written += len(chunk)
            if bytes_written > max_size:
                raise HTTPException(
                    413,
                    f"file too large (max {max_size // (1024 * 1024)}MB)",
                )
            await anyio.to_thread.run_sync(f.write, chunk)

    return bytes_written


EXTENSIONS = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/heic": "heic",
    "image/heif": "heif",
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/x-msvideo": "avi",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/wav": "wav",
    "audio/ogg": "ogg",
    "audio/webm": "webm",
    "audio/x-m4a": "m4a",
}


class MediaPathError(ValueError):
    """A stored path resolved outside its owner's upload folder."""


def _uploads_root() -> Path:
    return (Path(AppConfig.data_dir or "/data") / "uploads").resolve()


def _owner_dir(owner: MediaOwner) -> Path:
    root = _uploads_root()
    d = (root / str(owner.user_id) / str(owner.public_id)).resolve()
    if d == root or not d.is_relative_to(root):
        raise MediaPathError(f"owner dir outside uploads root: {d}")
    return d


def _file_path(owner: MediaOwner, filename_stored: str) -> Path:
    d = _owner_dir(owner)
    p = (d / filename_stored).resolve()
    if p == d or not p.is_relative_to(d):
        raise MediaPathError(f"media path outside owner dir: {p}")
    return p


def path(owner: MediaOwner, media: Media) -> Path:
    """Return the on-disk path of ``media``. Raises ``MediaPathError`` on traversal."""
    return _file_path(owner, media.filename_stored)


async def save(owner: MediaOwner, upload: UploadFile) -> dict[str, Any]:
    """Validate and write ``upload`` into ``owner``'s folder.

    Returns the media row fields (everything except the owner FKs).
    Raises HTTPException 400 (bad type / content, empty) or 413 (oversize).
    """
    mime = upload.content_type
    if mime not in ALLOWED_MIMES:
        raise HTTPException(400, "file type not allowed")
    if mime in ALLOWED_IMAGE_MIMES:
        media_type, max_mb = "image", AppConfig.max_image_size_mb
    elif mime in ALLOWED_VIDEO_MIMES:
        media_type, max_mb = "video", AppConfig.max_video_size_mb
    else:
        media_type, max_mb = "audio", AppConfig.max_audio_size_mb

    stored = f"{uuid.uuid4()}.{EXTENSIONS.get(mime, 'bin')}"
    dest = _file_path(owner, stored)
    dest.parent.mkdir(parents=True, exist_ok=True)
    size_bytes = await save_upload_file(upload, dest, max_mb * 1024 * 1024, mime)
    return {
        "filename_original": upload.filename or "unknown",
        "filename_stored": stored,
        "media_type": media_type,
        "mime_type": mime,
        "size_bytes": size_bytes,
    }


def delete(owner: MediaOwner, media: Media) -> None:
    """Remove one media file. Call after commit; never raises."""
    try:
        path(owner, media).unlink(missing_ok=True)
    except (MediaPathError, OSError) as e:
        logger.error("media_delete_failed media_id=%s error=%s", media.public_id, e)


def purge(owner: MediaOwner) -> None:
    """Remove ``owner``'s whole upload folder. Call after commit; never raises."""
    try:
        d = _owner_dir(owner)
        if d.is_dir():
            shutil.rmtree(d)
            logger.info("media_purge owner_id=%s path=%s", owner.public_id, d)
    except (MediaPathError, OSError) as e:
        logger.error("media_purge_failed owner_id=%s error=%s", owner.public_id, e)


async def resolve_media_owner(
    db: AsyncSession,
    media_id: PrefixUUID,
    *,
    user_id: int | None = None,
    share_link_id: int | None = None,
) -> tuple[Media | None, MediaOwner | None]:
    """Find a media row and its place / overnight spot, place first.

    Scope with ``user_id`` (media must belong to that user) and/or
    ``share_link_id`` (owner must be attached to that share link).
    Returns ``(None, None)`` if no media matches; ``(media, None)`` if the
    media exists but its owner is missing or out of scope.
    """
    pm_stmt = select(PlaceMedia).where(PlaceMedia.public_id == media_id)
    if user_id is not None:
        pm_stmt = pm_stmt.where(PlaceMedia.user_id == user_id)
    pm = await db.scalar(pm_stmt)
    if pm:
        place_stmt = select(Place).where(Place.id == pm.place_id)
        if share_link_id is not None:
            place_stmt = place_stmt.join(share_link_places, share_link_places.c.place_id == Place.id).where(
                share_link_places.c.share_link_id == share_link_id
            )
        place = await db.scalar(place_stmt)
        if place:
            return pm, place

    sm_stmt = select(OvernightSpotMedia).where(OvernightSpotMedia.public_id == media_id)
    if user_id is not None:
        sm_stmt = sm_stmt.where(OvernightSpotMedia.user_id == user_id)
    sm = await db.scalar(sm_stmt)
    if not sm:
        return None, None
    spot_stmt = select(OvernightSpot).where(OvernightSpot.id == sm.overnight_spot_id)
    if share_link_id is not None:
        spot_stmt = spot_stmt.join(
            share_link_overnight_spots,
            share_link_overnight_spots.c.overnight_spot_id == OvernightSpot.id,
        ).where(share_link_overnight_spots.c.share_link_id == share_link_id)
    return sm, await db.scalar(spot_stmt)
