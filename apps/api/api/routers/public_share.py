"""Public unauthenticated share endpoints: load what a Share link selects and shape the public page.

The privacy rules live in :mod:`api.share_view`; the password cookie in :mod:`api.share_unlock`.
"""

from __future__ import annotations

from datetime import UTC, date, datetime

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from tracker_core.queries import positions_in_window
from tracker_core.store.ids import PrefixUUID
from tracker_core.store.models import OvernightSpotMedia, PlaceMedia, ShareLink, Trip, User
from tracker_core.store.security import ShareLinkNotFound, hash_share_token

from .. import media_utils, share_unlock
from ..deps import get_share_db
from ..limiter import limiter
from ..media_utils import Media, MediaOwner
from ..ownership import resolve_media_owner
from ..schemas import Language, UTCModel, media_order
from ..share_view import ShareView, photo_day

MAX_SHARE_POINTS = 20_000


class PublicMediaOut(BaseModel):
    """Public place / overnight spot media info. Only the local day, never a time or the EXIF position."""

    id: PrefixUUID
    media_type: str
    mime_type: str
    taken_on: date


def _public_media(m: Media, lon: float) -> PublicMediaOut:
    """``lon`` is the unblurred parent longitude; only the derived date leaves the server."""
    return PublicMediaOut(id=m.public_id, media_type=m.media_type, mime_type=m.mime_type, taken_on=photo_day(m, lon))


class PublicPlaceOut(BaseModel):
    """Public place info (no user-identifying data)."""

    id: PrefixUUID
    name: str
    notes: str | None = None
    lon: float
    lat: float
    place_category: str
    media: list[PublicMediaOut] = []


class PublicOvernightSpotOut(BaseModel):
    """Public overnight spot info."""

    id: PrefixUUID
    name: str
    notes: str | None = None
    lon: float
    lat: float
    nights_count: int
    media: list[PublicMediaOut] = []


class PublicPositionOut(UTCModel):
    """Position with optional coordinate degradation."""

    time_id: datetime
    lon: float
    lat: float


class PublicShareOut(UTCModel):
    """Public share data."""

    trip_name: str
    trip_description: str | None
    started_at: datetime
    ended_at: datetime | None
    blur_meters: int
    delay_hours: int
    ongoing: bool  # more track can still appear through this link
    positions: list[PublicPositionOut]
    places: list[PublicPlaceOut]
    overnight_spots: list[PublicOvernightSpotOut] = Field(default_factory=list)
    language: Language | None = None  # the link's, else the owner's; null = the viewer's browser decides


# --- lookup -----------------------------------------------------------------


async def _load(db: AsyncSession, *where) -> ShareLink | None:
    return await db.scalar(
        select(ShareLink)
        .options(
            selectinload(ShareLink.trip).selectinload(Trip.places),
            selectinload(ShareLink.trip).selectinload(Trip.overnight_spots),
            selectinload(ShareLink.selected_places),
            selectinload(ShareLink.selected_overnight_spots),
        )
        .where(*where),
    )


async def lookup(db: AsyncSession, token: str) -> ShareLink:
    """Return the active link for ``token`` or raise :class:`ShareLinkNotFound`. No password check."""
    link = await _load(db, ShareLink.token == hash_share_token(token))
    if not link or not link.is_active:
        raise ShareLinkNotFound
    return link


async def resolve(db: AsyncSession, token: str, request: Request) -> ShareView:
    """Look up an active link, enforce its password, and fix its time window."""
    link = await lookup(db, token)
    share_unlock.check_unlocked(link, request)
    return ShareView.at(link, datetime.now(UTC))


async def preview(db: AsyncSession, link: ShareLink) -> ShareView:
    """``link`` as the public sees it, without active or password check. The caller checks ownership."""
    return ShareView.at(await _load(db, ShareLink.id == link.id), datetime.now(UTC))


# --- loading + shaping a view ------------------------------------------------


async def load_media(db: AsyncSession, view: ShareView, media_id: PrefixUUID) -> tuple[Media, MediaOwner] | None:
    """Media row + owner if ``view`` may serve it, else ``None``."""
    link = view.link
    # With include_all the selection join would miss new Places: scope to the owner, can_serve checks the Trip.
    if link.include_all:
        row, owner = await resolve_media_owner(db, media_id, user_id=link.user_id)
    else:
        row, owner = await resolve_media_owner(db, media_id, share_link_id=link.id)
    if row is None or owner is None or not view.can_serve(owner) or not view.media_visible(row):
        return None
    return row, owner


async def page(db: AsyncSession, view: ShareView) -> PublicShareOut:
    """The whole public share page."""
    link = view.link
    trip = link.trip
    return PublicShareOut(
        trip_name=trip.name,
        trip_description=trip.description,
        started_at=view.start,
        ended_at=view.end,
        blur_meters=link.blur_meters,
        delay_hours=link.delay_hours,
        ongoing=view.ongoing,
        positions=await positions(db, view),
        places=await places(db, view),
        overnight_spots=await spots(db, view),
        language=link.language or await db.scalar(select(User.language).where(User.id == link.user_id)),
    )


async def positions(db: AsyncSession, view: ShareView) -> list[PublicPositionOut]:
    if view.end < view.start:
        return []
    rows = await positions_in_window(db, view.link.trip.device_id, view.start, view.end, max_points=MAX_SHARE_POINTS)
    out = []
    for p in rows:
        lon, lat = view.blur(p.lon, p.lat)
        out.append(PublicPositionOut(time_id=p.time_id, lon=lon, lat=lat))
    return out


async def places(db: AsyncSession, view: ShareView) -> list[PublicPlaceOut]:
    by_place = await _media_by(db, PlaceMedia, PlaceMedia.place_id, [p.id for p in view.places()])
    out = []
    for place, shown in view.visible_places(by_place):
        lon, lat = view.blur(place.lon, place.lat)
        out.append(
            PublicPlaceOut(
                id=place.public_id,
                name=place.name,
                notes=place.notes,
                lon=lon,
                lat=lat,
                place_category=place.place_category,
                media=[_public_media(m, place.lon) for m in shown],
            ),
        )
    return out


async def spots(db: AsyncSession, view: ShareView) -> list[PublicOvernightSpotOut]:
    by_spot = await _media_by(
        db, OvernightSpotMedia, OvernightSpotMedia.overnight_spot_id, [s.id for s in view.spots()]
    )
    out = []
    for spot, shown in view.visible_spots(by_spot):
        lon, lat = view.blur(spot.lon, spot.lat)
        out.append(
            PublicOvernightSpotOut(
                id=spot.public_id,
                name=spot.name,
                notes=spot.notes,
                lon=lon,
                lat=lat,
                nights_count=spot.nights_count,
                media=[_public_media(m, spot.lon) for m in shown],
            ),
        )
    return out


async def _media_by(db: AsyncSession, model, owner_col, owner_ids: list[int]) -> dict[int, list]:
    if not owner_ids:
        return {}
    grouped: dict[int, list] = {}
    rows = await db.scalars(select(model).where(owner_col.in_(owner_ids)).order_by(*media_order(model)))
    for m in rows.all():
        grouped.setdefault(getattr(m, owner_col.key), []).append(m)
    return grouped


# --- routes -------------------------------------------------------------------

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
    link = await lookup(db, token)
    if link.password_hash is None:
        return {"ok": True}
    response = Response(content='{"ok": true}', media_type="application/json")
    await share_unlock.unlock(link, body.password, response)
    return response


@router.get("/share/{token}", response_model=PublicShareOut)
@limiter.limit("30/minute;300/hour")
async def get_public_share(
    request: Request,
    token: str,
    db: AsyncSession = Depends(get_share_db),
) -> PublicShareOut:
    """Get public share data by token (no auth required)."""
    return await page(db, await resolve(db, token, request))


async def _shared_media(db: AsyncSession, token: str, media_id: PrefixUUID, request: Request):
    """Media row + owner if the share link may serve it, else 404."""
    found = await load_media(db, await resolve(db, token, request), media_id)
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
