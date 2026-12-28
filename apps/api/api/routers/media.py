"""Media file serving."""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession
from tracker_core.store.ids import PrefixUUID
from tracker_core.store.models import User

from .. import media_utils
from ..deps import current_user, get_db
from ..ownership import own_media

logger = logging.getLogger(__name__)

router = APIRouter()


@router.get("/media/{media_id}/serve")
async def serve_media(
    media_id: PrefixUUID,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """Serve a media file (image/video)."""
    m, owner = await own_media(db, user, media_id)

    try:
        file_path = media_utils.path(owner, m)
    except media_utils.MediaPathError:
        raise HTTPException(404, "file not found") from None

    if not file_path.exists():
        raise HTTPException(404, "file not found")

    return FileResponse(
        file_path,
        media_type=m.mime_type,
        filename=m.filename_original,
        headers={"Cache-Control": "private, max-age=86400"},
    )


@router.get("/media/{media_id}/thumb")
async def serve_media_thumb(
    media_id: PrefixUUID,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """Serve a small JPEG thumbnail of an image; 404 for other media types."""
    m, owner = await own_media(db, user, media_id)
    return FileResponse(
        await media_utils.thumb(owner, m),
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=86400"},
    )
