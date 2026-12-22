"""Media storage for place and overnight-spot attachments.

Validation (MIME, magic bytes, size), image and video cleaning (``media_clean``), on-disk layout
(``data_dir/uploads/{user_id}/{owner_public_id}/{filename_stored}``, image thumbnails next to it as
``{stem}.thumb.jpg``) and file removal live here. Routers only resolve ownership, call ``save`` /
``path`` / ``thumb`` / ``delete`` / ``purge`` and shape responses; a router that picks the
owner from the medium's metadata calls ``clean`` then ``store_image`` (photos) or
``spool_video``, ``media_clean.probe_video`` then ``store_video`` (videos) instead of ``save``. Callers must invoke
``delete`` / ``purge`` only after the DB commit succeeded, and commit a new
row via ``commit_new`` so a failed commit removes the just-saved file.
"""

from __future__ import annotations

import contextlib
import hashlib
import logging
import os
import shutil
import tempfile
import uuid
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import anyio
from fastapi import HTTPException, UploadFile
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from tracker_core.internal.appctx.config import AppConfig
from tracker_core.store.models import (
    OvernightSpot,
    OvernightSpotMedia,
    Place,
    PlaceMedia,
)

from . import media_clean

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
    "video/quicktime": b"ftyp",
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


async def _read_chunks(file: UploadFile, max_size: int, mime_type: str) -> AsyncIterator[bytes]:
    """Yield ``file`` in chunks; the first chunk is checked against ``mime_type`` magic bytes.

    Raises HTTPException 400 for empty file or magic-byte mismatch, 413 for oversize.
    """
    chunk = await file.read(CHUNK_SIZE)
    if not chunk:
        raise HTTPException(400, "empty file")
    if not validate_magic_bytes(chunk, mime_type):
        raise HTTPException(400, "file content does not match declared type")
    total = 0
    while chunk:
        total += len(chunk)
        if total > max_size:
            raise HTTPException(413, f"file too large (max {max_size // (1024 * 1024)}MB)")
        yield chunk
        chunk = await file.read(CHUNK_SIZE)


async def save_upload_file(
    file: UploadFile,
    dest: Path,
    max_size: int,
    mime_type: str,
) -> int:
    """Stream ``file`` to ``dest`` in chunks while enforcing size cap.

    The first chunk is validated against ``mime_type`` magic bytes before
    anything is written; only then is ``dest``'s parent directory created. Writes run on a thread pool so the event loop is not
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
    chunks = _read_chunks(file, max_size, mime_type)
    first = await anext(chunks)
    dest.parent.mkdir(parents=True, exist_ok=True)
    bytes_written = len(first)
    with dest.open("wb") as f:
        await anyio.to_thread.run_sync(f.write, first)
        async for chunk in chunks:
            bytes_written += len(chunk)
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


def thumb_path(original: Path) -> Path:
    """Where the thumbnail of the stored file ``original`` lives."""
    return original.with_name(f"{original.stem}.thumb.jpg")


async def thumb(owner: MediaOwner, media: Media) -> Path:
    """Return the path of ``media``'s thumbnail, made on first call and reused after.

    Raises HTTPException 404 for non-images and for a missing or unreadable original.
    """
    if media.media_type != "image":
        raise HTTPException(404, "no thumbnail for this media type")
    try:
        src = path(owner, media)
        dest = thumb_path(src)
        if not dest.exists():
            data = await anyio.to_thread.run_sync(media_clean.make_thumbnail, src)
            # Temp file + atomic rename: concurrent first requests never serve a half-written thumb.
            tmp = dest.with_name(f"{dest.name}.{uuid.uuid4()}.tmp")
            try:
                await anyio.to_thread.run_sync(tmp.write_bytes, data)
                os.replace(tmp, dest)
            except BaseException:
                tmp.unlink(missing_ok=True)
                raise
            if not src.exists():  # deleted while we made it: don't leave an orphan thumb
                dest.unlink(missing_ok=True)
                raise media_clean.UnreadableImageError("original deleted")
    except (MediaPathError, media_clean.UnreadableImageError):
        raise HTTPException(404, "file not found") from None
    return dest


async def save(owner: MediaOwner, upload: UploadFile) -> dict[str, Any]:
    """Validate and write ``upload`` into ``owner``'s folder.

    Returns the media row fields (everything except the owner FKs).
    Raises HTTPException 400 (bad type / content, empty), 413 (oversize) or 507 (disk low).
    """
    mime = upload.content_type
    if mime in ALLOWED_IMAGE_MIMES:
        return {"filename_original": upload.filename or "unknown", **await store_image(owner, await clean(upload))}
    if mime in ALLOWED_VIDEO_MIMES:
        async with spool_video(upload, owner.user_id) as (src, sha256):
            fields = await store_video(owner, src, mime)
        return {"filename_original": upload.filename or "unknown", **fields, "sha256_original": sha256}
    if mime not in ALLOWED_AUDIO_MIMES:
        raise HTTPException(400, "file type not allowed")
    media_type, max_mb = "audio", AppConfig.max_audio_size_mb
    _check_free_disk(upload.size or 0)

    stored = f"{uuid.uuid4()}.{EXTENSIONS.get(mime, 'bin')}"
    dest = _file_path(owner, stored)
    try:
        size_bytes = await save_upload_file(upload, dest, max_mb * 1024 * 1024, mime)
    except BaseException:
        remove_new(dest)  # 413 mid-stream would otherwise leave a partial file
        raise
    return {
        "filename_original": upload.filename or "unknown",
        "filename_stored": stored,
        "media_type": media_type,
        "mime_type": mime,
        "size_bytes": size_bytes,
    }


def _check_free_disk(upload_size: int) -> None:
    """Raise 507 if storing ``upload_size`` bytes would leave less than ``MIN_FREE_DISK_MB`` free."""
    # shortcut: soft guard on the raw upload size; concurrent uploads can each pass, and Starlette's
    # temp spool may already sit on this volume. Upgrade to reserved space if the margin proves too thin.
    free = shutil.disk_usage(AppConfig.data_dir or "/data").free
    if free - upload_size < AppConfig.min_free_disk_mb * 1024 * 1024:
        raise HTTPException(507, "not enough free disk space on the server to store this upload")


async def clean(upload: UploadFile) -> media_clean.CleanedImage:
    """Validate, disk-guard and clean an image upload in memory; ``store_image`` writes it.

    Split from ``save`` so a caller can pick the owner from the photo's metadata.
    The original never touches disk (ADR 0001). Raises HTTPException 400, 413 or 507.
    """
    mime = upload.content_type
    if mime not in ALLOWED_IMAGE_MIMES:
        raise HTTPException(400, "file type not allowed")
    _check_free_disk(upload.size or 0)
    chunks = _read_chunks(upload, AppConfig.max_image_size_mb * 1024 * 1024, mime)
    original = b"".join([chunk async for chunk in chunks])
    try:
        return await anyio.to_thread.run_sync(media_clean.clean_image, original)
    except media_clean.UnreadableImageError:
        raise HTTPException(400, "could not read image") from None


async def store_image(owner: MediaOwner, cleaned: media_clean.CleanedImage) -> dict[str, Any]:
    """Write ``cleaned`` under a new name; return the row fields except ``filename_original``."""
    stored = f"{uuid.uuid4()}.jpg"
    dest = _file_path(owner, stored)
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        await anyio.to_thread.run_sync(dest.write_bytes, cleaned.data)
    except BaseException:
        remove_new(dest)
        raise
    return {
        "filename_stored": stored,
        "media_type": "image",
        "mime_type": "image/jpeg",
        "size_bytes": len(cleaned.data),
        "taken_at": cleaned.taken_at,
        "lat": cleaned.lat,
        "lon": cleaned.lon,
        "sha256_original": cleaned.sha256_original,
    }


@contextlib.asynccontextmanager
async def spool_video(upload: UploadFile, user_id: int) -> AsyncIterator[tuple[Path, str]]:
    """Validate a video upload and hold the original in a temp file; yield its path and SHA-256.

    The original is deleted on exit, also on failure (ADR 0001). ffmpeg errors raised inside the
    block become HTTPException 503 / 400; validation raises 400, 413 or 507.
    """
    mime = upload.content_type
    if mime not in ALLOWED_VIDEO_MIMES:
        raise HTTPException(400, "file type not allowed")
    _check_free_disk(upload.size or 0)
    sha = hashlib.sha256()
    # Same temp dir Starlette already spools the upload to.
    with tempfile.NamedTemporaryFile(suffix=f".{EXTENSIONS[mime]}") as original:
        async for chunk in _read_chunks(upload, AppConfig.max_video_size_mb * 1024 * 1024, mime):
            sha.update(chunk)
            await anyio.to_thread.run_sync(original.write, chunk)
        original.flush()
        try:
            yield Path(original.name), sha.hexdigest()
        except media_clean.FfmpegMissingError:
            raise HTTPException(503, "video uploads unavailable: ffmpeg is not installed on the server") from None
        except media_clean.UnreadableVideoError as exc:
            logger.warning("video_clean_failed", extra={"user_id": user_id, "error": str(exc)[:500]})
            raise HTTPException(400, "could not read video") from None


async def store_video(owner: MediaOwner, src: Path, mime: str) -> dict[str, Any]:
    """Write ``src`` re-wrapped without metadata under a new name (no hash).

    Raises ``FfmpegMissingError`` / ``UnreadableVideoError``.
    """
    stored = f"{uuid.uuid4()}.{EXTENSIONS[mime]}"
    dest = _file_path(owner, stored)
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        taken_at, lat, lon = await media_clean.clean_video(src, dest)
    except BaseException:
        remove_new(dest)
        raise
    return {
        "filename_stored": stored,
        "media_type": "video",
        "mime_type": mime,
        "size_bytes": dest.stat().st_size,
        "taken_at": taken_at,
        "lat": lat,
        "lon": lon,
    }


async def clean_stored(owner: MediaOwner, media: Media) -> dict[str, Any]:
    """Backfill: write a cleaned copy of a legacy (uncleaned) file next to it; return the new row fields.

    The legacy file stays until the caller has committed the new fields, then ``delete``s it, so the
    row always points at a complete file. Raises the ``media_clean`` errors and ``OSError``.
    """
    src = path(owner, media)
    if media.media_type == "image":
        original = await anyio.to_thread.run_sync(src.read_bytes)
        return await store_image(owner, await anyio.to_thread.run_sync(media_clean.clean_image, original))
    with src.open("rb") as f:
        sha = (await anyio.to_thread.run_sync(hashlib.file_digest, f, "sha256")).hexdigest()
    return {**await store_video(owner, src, media.mime_type), "sha256_original": sha}


async def commit_new(db: AsyncSession, owner: MediaOwner, media: Media) -> None:
    """Add and commit a row whose file ``save`` just wrote; drop the file if the commit fails."""
    dest = path(owner, media)  # before commit: a failed commit expires ``owner``
    db.add(media)
    try:
        await db.commit()
    except Exception as exc:  # not BaseException: cancelled after COMMIT, an orphan file beats a missing one
        remove_new(dest)
        if isinstance(exc, IntegrityError) and "sha256" in str(exc.orig):  # SQLite names the column, Postgres the index
            await db.rollback()
            raise HTTPException(409, "duplicate: this file is already uploaded") from None
        raise


def remove_new(dest: Path) -> None:
    """Drop a just-written file, and its owner folder if that is now empty."""
    dest.unlink(missing_ok=True)
    with contextlib.suppress(OSError):
        dest.parent.rmdir()


def delete(owner: MediaOwner, media: Media) -> None:
    """Remove one media file and its thumbnail. Call after commit; never raises."""
    try:
        p = path(owner, media)
        p.unlink(missing_ok=True)
        thumb_path(p).unlink(missing_ok=True)
    except (MediaPathError, OSError) as e:
        logger.error(
            "media_delete_failed",
            extra={"user_id": owner.user_id, "media_id": str(media.public_id), "error": str(e)},
        )


def purge(owner: MediaOwner) -> None:
    """Remove ``owner``'s whole upload folder. Call after commit; never raises."""
    try:
        d = _owner_dir(owner)
        if d.is_dir():
            shutil.rmtree(d)
            logger.info(
                "media_purge",
                extra={"user_id": owner.user_id, "owner_id": str(owner.public_id), "path": str(d)},
            )
    except (MediaPathError, OSError) as e:
        logger.error(
            "media_purge_failed",
            extra={"user_id": owner.user_id, "owner_id": str(owner.public_id), "error": str(e)},
        )
