"""Privacy rules for public share links, applied in one place.

``resolve`` turns a share token into a :class:`ShareView`: link lookup,
active check and password gate. The view fixes the effective time window
(trip bounds, share range, delay cutoff) once and exposes only data that is
already selected, cut off and blurred. ``can_serve`` is the selection / spot
rule for owners; ``media_visible`` is the time rule every medium must also pass.
"""

from __future__ import annotations

import hashlib
import hmac
import math
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta

from fastapi import HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from tracker_core.internal.appctx.config import AppConfig
from tracker_core.queries import positions_in_window
from tracker_core.store.ids import PrefixUUID
from tracker_core.store.models import (
    OvernightSpot,
    OvernightSpotMedia,
    Place,
    PlaceMedia,
    ShareLink,
    Trip,
    User,
)
from tracker_core.store.security import hash_share_token, verify_password
from tracker_core.timeutil import align_tz, solar_date

from .media_utils import Media, MediaOwner
from .ownership import resolve_media_owner
from .schemas import Language, UTCModel, media_order

LINK_NOT_FOUND = "Share link not found or inactive"
MAX_SHARE_POINTS = 20_000
_UNLOCK_TTL = timedelta(days=7)
# Days start at 04:00 local, so a photo after midnight stays on the evening's day. Mirrors DAY_START_H in apps/web.
DAY_START = timedelta(hours=4)


class PublicMediaOut(BaseModel):
    """Public place / overnight spot media info. Only the local day, never a time or the EXIF position."""

    id: PrefixUUID
    media_type: str
    mime_type: str
    taken_on: date


def _public_media(m: Media, lon: float) -> PublicMediaOut:
    """``lon`` is the unblurred parent longitude; only the derived date leaves the server."""
    return PublicMediaOut(
        id=m.public_id,
        media_type=m.media_type,
        mime_type=m.mime_type,
        taken_on=solar_date((m.taken_at or m.created_at) - DAY_START, lon),
    )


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


def _degrade_coordinate(coord: float, meters: int, lat: float | None = None) -> float:
    """Snap a coordinate to an N-meter grid (0 = untouched). Longitude scales by ``lat``."""
    if meters == 0:
        return coord
    degrees_per_meter = 1 / (111320 * math.cos(math.radians(lat))) if lat is not None else 1 / 111320
    degrees = meters * degrees_per_meter
    return round(coord / degrees) * degrees


def _effective_share_window(link: ShareLink, now_utc: datetime) -> tuple[datetime, datetime, bool]:
    """Clamp effective share window to trip bounds + delay cutoff.

    Also returns ``ongoing``: true while the end still trails now - delay, i.e. neither the Trip end
    nor the share end cut it, so more track can still appear.
    """
    trip = link.trip
    cutoff = now_utc - timedelta(hours=link.delay_hours)
    trip_start = trip.started_at
    trip_end = trip.ended_at or align_tz(now_utc, trip_start)

    start = trip_start
    if link.share_started_at is not None:
        start = max(trip_start, align_tz(link.share_started_at, trip_start))

    end = trip_end
    if link.share_ended_at is not None:
        end = min(trip_end, align_tz(link.share_ended_at, trip_end))

    if link.delay_hours > 0:
        end = min(end, align_tz(cutoff, end))

    ongoing = all(align_tz(b, cutoff) > cutoff for b in (trip.ended_at, link.share_ended_at) if b is not None)
    return start, end, ongoing


# --- password unlock cookie -------------------------------------------------


def _unlock_cookie_name(link: ShareLink) -> str:
    return f"share_unlock_{link.public_id}"


def _sign(link: ShareLink, timestamp_seconds: int) -> str:
    # Bound to the password hash so changing the password voids old cookies.
    payload = f"{link.public_id}:{timestamp_seconds}:{link.password_hash}"
    return hmac.new(AppConfig.jwt_secret.encode(), payload.encode(), hashlib.sha256).hexdigest()


def _verify_unlock_cookie_value(link: ShareLink, cookie_value: str) -> bool:
    try:
        cookie_parts = cookie_value.split(":")
        if len(cookie_parts) != 2:
            return False
        timestamp_string, signature_hex = cookie_parts
        timestamp_seconds = int(timestamp_string)
        if datetime.now(UTC).timestamp() > timestamp_seconds:
            return False
        return hmac.compare_digest(signature_hex, _sign(link, timestamp_seconds))
    except Exception:
        return False


def unlock(link: ShareLink, password: str, response: Response) -> None:
    """Check ``password`` and set the unlock cookie on ``response``; 401 if wrong."""
    if link.password_hash is None or not verify_password(password, link.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Incorrect password")
    timestamp_seconds = int((datetime.now(UTC) + _UNLOCK_TTL).timestamp())
    response.set_cookie(
        key=_unlock_cookie_name(link),
        value=f"{timestamp_seconds}:{_sign(link, timestamp_seconds)}",
        max_age=int(_UNLOCK_TTL.total_seconds()),
        httponly=True,
        secure=AppConfig.auth_cookie_secure and not AppConfig.dev_insecure_cookies,
        samesite="lax",
        path="/",
    )


def _check_unlocked(link: ShareLink, request: Request) -> None:
    if link.password_hash is None:
        return
    cookie_value = request.cookies.get(_unlock_cookie_name(link))
    if not cookie_value or not _verify_unlock_cookie_value(link, cookie_value):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="PASSWORD_REQUIRED")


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
    """Return the active link for ``token`` or raise 404. No password check."""
    link = await _load(db, ShareLink.token == hash_share_token(token))
    if not link or not link.is_active:
        raise HTTPException(status.HTTP_404_NOT_FOUND, LINK_NOT_FOUND)
    return link


def _view(db: AsyncSession, link: ShareLink) -> ShareView:
    start, end, ongoing = _effective_share_window(link, datetime.now(UTC))
    return ShareView(db, link, start, end, ongoing)


async def resolve(db: AsyncSession, token: str, request: Request) -> ShareView:
    """Look up an active link, enforce its password, and fix its time window."""
    link = await lookup(db, token)
    _check_unlocked(link, request)
    return _view(db, link)


async def preview(db: AsyncSession, link: ShareLink) -> ShareView:
    """``link`` as the public sees it, without active or password check. The caller checks ownership."""
    return _view(db, await _load(db, ShareLink.id == link.id))


# --- the view ---------------------------------------------------------------


@dataclass(frozen=True)
class ShareView:
    """What a share link may reveal. Every accessor returns filtered, blurred data."""

    db: AsyncSession
    link: ShareLink
    start: datetime
    end: datetime
    ongoing: bool

    def _blur(self, lon: float, lat: float) -> tuple[float, float]:
        meters = self.link.blur_meters
        return _degrade_coordinate(lon, meters, lat=lat), _degrade_coordinate(lat, meters)

    def _shared_places(self) -> list[Place]:
        return self.link.trip.places if self.link.include_all else self.link.selected_places

    def _shared_spots(self) -> list[OvernightSpot]:
        return self.link.trip.overnight_spots if self.link.include_all else self.link.selected_overnight_spots

    def can_serve(self, owner: MediaOwner) -> bool:
        """Shared place, or shared spot whose last stay is not after the window end.

        Shared means selected, or on the Trip with ``include_all``.
        Not the whole rule: media must also pass ``media_visible``, and ``places()`` hides Places without visible media.
        """
        if isinstance(owner, Place):
            return any(p.id == owner.id for p in self._shared_places())
        if not any(s.id == owner.id for s in self._shared_spots()):
            return False
        return owner.last_stay_at is None or self._not_after_end(owner.last_stay_at)

    def _not_after_end(self, at: datetime) -> bool:
        return align_tz(at, self.end) <= self.end

    def media_visible(self, media: Media) -> bool:
        """Capture time (upload time if unknown) is not after the window end."""
        return self._not_after_end(media.taken_at or media.created_at)

    async def media(self, media_id: PrefixUUID) -> tuple[Media, MediaOwner] | None:
        """Media row + owner if this link may serve it, else ``None``."""
        # With include_all the selection join would miss new Places: scope to the owner, can_serve checks the Trip.
        if self.link.include_all:
            media, owner = await resolve_media_owner(self.db, media_id, user_id=self.link.user_id)
        else:
            media, owner = await resolve_media_owner(self.db, media_id, share_link_id=self.link.id)
        if media is None or owner is None or not self.can_serve(owner) or not self.media_visible(media):
            return None
        return media, owner

    async def out(self) -> PublicShareOut:
        """The whole public share page."""
        trip = self.link.trip
        return PublicShareOut(
            trip_name=trip.name,
            trip_description=trip.description,
            started_at=self.start,
            ended_at=self.end,
            blur_meters=self.link.blur_meters,
            delay_hours=self.link.delay_hours,
            ongoing=self.ongoing,
            positions=await self.positions(),
            places=await self.places(),
            overnight_spots=await self.spots(),
            language=self.link.language
            or await self.db.scalar(select(User.language).where(User.id == self.link.user_id)),
        )

    async def positions(self) -> list[PublicPositionOut]:
        if self.end < self.start:
            return []
        rows = await positions_in_window(
            self.db, self.link.trip.device_id, self.start, self.end, max_points=MAX_SHARE_POINTS
        )
        out = []
        for p in rows:
            lon, lat = self._blur(p.lon, p.lat)
            out.append(PublicPositionOut(time_id=p.time_id, lon=lon, lat=lat))
        return out

    async def places(self) -> list[PublicPlaceOut]:
        places = [p for p in self._shared_places() if self.can_serve(p)]
        media = await self._media_by(PlaceMedia, PlaceMedia.place_id, [p.id for p in places])
        out = []
        for place in places:
            all_media = media.get(place.id, [])
            shown = [m for m in all_media if self.media_visible(m)]
            # A Place appears with its first visible medium; one without media by its own age.
            if not (shown if all_media else self._not_after_end(place.created_at)):
                continue
            lon, lat = self._blur(place.lon, place.lat)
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

    async def spots(self) -> list[PublicOvernightSpotOut]:
        spots = [s for s in self._shared_spots() if self.can_serve(s)]
        media = await self._media_by(OvernightSpotMedia, OvernightSpotMedia.overnight_spot_id, [s.id for s in spots])
        out = []
        for spot in spots:
            lon, lat = self._blur(spot.lon, spot.lat)
            out.append(
                PublicOvernightSpotOut(
                    id=spot.public_id,
                    name=spot.name,
                    notes=spot.notes,
                    lon=lon,
                    lat=lat,
                    nights_count=spot.nights_count,
                    media=[_public_media(m, spot.lon) for m in media.get(spot.id, []) if self.media_visible(m)],
                ),
            )
        return out

    async def _media_by(self, model, owner_col, owner_ids: list[int]) -> dict[int, list]:
        if not owner_ids:
            return {}
        grouped: dict[int, list] = {}
        rows = await self.db.scalars(select(model).where(owner_col.in_(owner_ids)).order_by(*media_order(model)))
        for m in rows.all():
            grouped.setdefault(getattr(m, owner_col.key), []).append(m)
        return grouped
