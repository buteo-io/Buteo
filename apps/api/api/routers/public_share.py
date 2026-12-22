"""Public unauthenticated share endpoints. Privacy rules live in :mod:`api.share_view`."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from tracker_core.store.ids import PrefixUUID

from .. import media_utils, share_view
from ..deps import get_share_db
from ..limiter import limiter
from ..share_view import PublicShareOut

router = APIRouter()


class VerifyPasswordIn(BaseModel):
    password: str


@router.post("/share/{token}/verify")
@limiter.limit("5/minute")
async def verify_share_password(
    request: Request,
    token: str,
    body: VerifyPasswordIn,
    db: AsyncSession = Depends(get_share_db),
):
    """Verify share link password and return secure cookie if correct."""
    _ = request
    link = await share_view.lookup(db, token)
    if link.password_hash is None:
        return {"ok": True}
    response = Response(content='{"ok": true}', media_type="application/json")
    share_view.unlock(link, body.password, response)
    return response


@router.get("/share/{token}", response_model=PublicShareOut)
@limiter.limit("30/minute;300/hour")
async def get_public_share(
    request: Request,
    token: str,
    db: AsyncSession = Depends(get_share_db),
) -> PublicShareOut:
    """Get public share data by token (no auth required)."""
    view = await share_view.resolve(db, token, request)
    trip = view.link.trip
    return PublicShareOut(
        trip_name=trip.name,
        trip_description=trip.description,
        started_at=view.start,
        ended_at=view.end,
        blur_meters=view.link.blur_meters,
        positions=await view.positions(),
        places=await view.places(),
        overnight_spots=await view.spots(),
    )


async def _shared_media(db: AsyncSession, token: str, media_id: PrefixUUID, request: Request):
    """Media row + owner if the share link may serve it, else 404."""
    view = await share_view.resolve(db, token, request)
    found = await view.media(media_id)
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Media not found")
    return found


@router.get("/share/{token}/media/{media_id}")
@limiter.limit("200/minute;600/hour")
async def serve_share_media(
    request: Request,
    token: str,
    media_id: PrefixUUID,
    db: AsyncSession = Depends(get_share_db),
):
    """Serve media for a public share (no auth required)."""
    media, owner = await _shared_media(db, token, media_id, request)
    try:
        file_path = media_utils.path(owner, media)
    except media_utils.MediaPathError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found") from None

    if not file_path.exists():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")

    # No filename=: the original filename is private and must not reach Content-Disposition.
    return FileResponse(
        file_path,
        media_type=media.mime_type,
        headers={"Cache-Control": "private, max-age=86400"},
    )


@router.get("/share/{token}/media/{media_id}/thumb")
@limiter.limit("200/minute;600/hour")
async def serve_share_media_thumb(
    request: Request,
    token: str,
    media_id: PrefixUUID,
    db: AsyncSession = Depends(get_share_db),
):
    """Serve an image thumbnail for a public share (no auth required); 404 for other media types."""
    media, owner = await _shared_media(db, token, media_id, request)
    # No filename=: the original filename is private and must not reach Content-Disposition.
    return FileResponse(
        await media_utils.thumb(owner, media),
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=86400"},
    )
