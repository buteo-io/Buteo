"""Batch photo upload, one photo per request, to a Trip or without one.

The server places each photo or video: it attaches it to the nearest Place on the Trip (or, without
a Trip, the nearest Place on no Trip) within ``ATTACH_RADIUS_M`` or creates a Place (category POI)
at its EXIF / QuickTime position.
"""

from __future__ import annotations

import dataclasses
import logging
from collections.abc import Awaitable, Callable
from datetime import UTC, date, datetime
from typing import Annotated, Any, Literal

import anyio
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import ColumnElement, and_, false, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from tracker_core.analytics import haversine_km
from tracker_core.features import Feature
from tracker_core.store.ids import PrefixUUID, gen_public_id
from tracker_core.store.models import Device, Entity, Place, PlaceMedia, Trip, User
from tracker_core.store.models import place_trips as place_trips_t
from tracker_core.timeutil import solar_date
from tracker_core.towns import nearest_poi, nearest_town

from .. import media_clean, media_utils
from ..deps import current_user, get_db, own_trip, require_feature
from ..limiter import limiter

logger = logging.getLogger(__name__)

router = APIRouter()

ATTACH_RADIUS_M = 200

# Default name per supported UI language: the POI or Town (or the word for photo) and the date as
# the web app's former ``trips.photoPlaceName`` with ``toLocaleDateString(lang, {day, month: "short", year})``.
_NAME_FORMATS = {
    "en": (
        "Photo",
        "{month} {day}, {year}",
        ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    ),
    "de": (
        "Foto",
        "{day}. {month} {year}",
        ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sept.", "Okt.", "Nov.", "Dez."],
    ),
}


class TripPhotoOut(BaseModel):
    status: Literal["created", "attached", "duplicate"]
    place_id: PrefixUUID
    media_id: PrefixUUID


class PhotoOut(TripPhotoOut):
    trip_id: PrefixUUID | None  # the Trip the photo was placed on; None without one and for duplicates


Sha256Hex = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]


ExifText = Annotated[str, StringConstraints(max_length=32)]


class Capture(BaseModel):
    """A picked photo's raw EXIF as the browser reads it; the server derives the Capture time from it."""

    sha256: Sha256Hex
    datetime_original: ExifText
    offset_time_original: ExifText | None = None
    subsec_time_original: ExifText | None = None
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)


class KnownHashesIn(BaseModel):
    hashes: list[Sha256Hex] = Field(max_length=1000)
    captures: list[Capture] = Field(default=[], max_length=1000)


class KnownHashesOut(BaseModel):
    known: list[str]


def nearest_label(lat: float, lon: float) -> str | None:
    """The nearest POI's name, else the nearest Town's, else None."""
    if poi := nearest_poi(lat, lon):
        return poi
    town = nearest_town(lat, lon)
    return town.name if town else None


def default_name(day: date, accept_language: str | None, label: str | None) -> str:
    """Default name "<POI, Town or Photo> · <date>" in the request language (first ``Accept-Language`` tag), else English."""
    lang = (accept_language or "").split(",")[0].split(";")[0].split("-")[0].strip().lower()
    photo, fmt, months = _NAME_FORMATS.get(lang, _NAME_FORMATS["en"])
    return f"{label or photo} · " + fmt.format(day=day.day, month=months[day.month - 1], year=day.year)


def _same_photo(sha256: str, taken_at: datetime | None, lat: float, lon: float) -> ColumnElement[bool]:
    """Same original bytes, or the same Capture time at exactly the same EXIF position.

    iPhone Safari re-encodes HEIC to JPEG on every pick, so the hash alone misses repeats.
    """
    same = PlaceMedia.sha256_original == sha256
    if taken_at is None:
        return same
    return or_(same, and_(PlaceMedia.taken_at == taken_at, PlaceMedia.lat == lat, PlaceMedia.lon == lon))


@router.post("/trips/{trip_id}/photos", response_model=TripPhotoOut)
@limiter.limit("60/minute;600/hour")  # same budget as per-Place uploads
async def upload_trip_photo(
    request: Request,
    trip_id: PrefixUUID,
    file: UploadFile = File(...),
    # A photo the browser resized: canvas drops the EXIF, so the form carries the original's.
    sha256: Annotated[Sha256Hex | None, Form()] = None,
    lat: Annotated[float | None, Form(ge=-90, le=90)] = None,
    lon: Annotated[float | None, Form(ge=-180, le=180)] = None,
    datetime_original: Annotated[ExifText | None, Form()] = None,
    offset_time_original: Annotated[ExifText | None, Form()] = None,
    subsec_time_original: Annotated[ExifText | None, Form()] = None,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_feature(Feature.CAN_WRITE)),
):
    """Place one photo or video on the Trip; one commit, so a failure leaves no Place, row or file.

    With ``sha256`` a photo's hash, position and Capture time come from the form, not the file.
    """
    trip, _device = await own_trip(db, user, trip_id)
    return await _upload(
        request, db, user, trip, file, sha256, lat, lon, datetime_original, offset_time_original, subsec_time_original
    )


@router.post("/photos", response_model=PhotoOut)
@limiter.limit("60/minute;600/hour")  # same budget as per-Place uploads
async def upload_photo(
    request: Request,
    file: UploadFile = File(...),
    sha256: Annotated[Sha256Hex | None, Form()] = None,
    lat: Annotated[float | None, Form(ge=-90, le=90)] = None,
    lon: Annotated[float | None, Form(ge=-180, le=180)] = None,
    datetime_original: Annotated[ExifText | None, Form()] = None,
    offset_time_original: Annotated[ExifText | None, Form()] = None,
    subsec_time_original: Annotated[ExifText | None, Form()] = None,
    trip: Annotated[Literal["auto", "none"], Form()] = "auto",
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_feature(Feature.CAN_WRITE)),
):
    """Like ``POST /trips/{id}/photos`` without a given Trip.

    ``trip=auto`` places the photo on the caller's Trip that spans its Capture time, else on no Trip;
    ``trip=none`` always on no Trip.
    """
    return await _upload(
        request,
        db,
        user,
        "auto" if trip == "auto" else None,
        file,
        sha256,
        lat,
        lon,
        datetime_original,
        offset_time_original,
        subsec_time_original,
    )


async def _upload(
    request: Request,
    db: AsyncSession,
    user: User,
    trip: Trip | Literal["auto"] | None,
    file: UploadFile,
    sha256: str | None,
    lat: float | None,
    lon: float | None,
    datetime_original: str | None,
    offset_time_original: str | None,
    subsec_time_original: str | None,
) -> PhotoOut:
    if file.content_type in media_utils.ALLOWED_VIDEO_MIMES:
        # Inside the block so ffmpeg errors become 400/503; HTTPExceptions pass through.
        async with media_utils.spool_video(file, user.id) as (src, video_sha):
            taken_at, lat, lon = await media_clean.probe_video(src)

            async def store_video(place: Place) -> dict[str, Any]:
                return {**await media_utils.store_video(place, src, file.content_type), "sha256_original": video_sha}

            return await _place_photo(request, db, user, trip, file, video_sha, taken_at, None, lat, lon, store_video)
    cleaned = await media_utils.clean(file)
    if sha256:
        # Without an EXIF offset the Capture time looks up the nearest Town: keep the event loop free.
        taken_at = await anyio.to_thread.run_sync(
            media_clean.capture_time, datetime_original, offset_time_original, subsec_time_original, lat, lon
        )
        cleaned = dataclasses.replace(
            cleaned,
            sha256_original=sha256,
            taken_at=taken_at,
            taken_on=media_clean.capture_date(datetime_original),
            lat=lat,
            lon=lon,
        )
    return await _place_photo(
        request,
        db,
        user,
        trip,
        file,
        cleaned.sha256_original,
        cleaned.taken_at,
        cleaned.taken_on,
        cleaned.lat,
        cleaned.lon,
        lambda place: media_utils.store_image(place, cleaned),
    )


async def _trip_at(db: AsyncSession, user: User, taken_at: datetime | None) -> Trip | None:
    """The caller's Trip spanning ``taken_at`` (an ongoing one up to now), the latest started if several."""
    if taken_at is None:
        return None
    # An ongoing Trip ends now (timeutil.trip_end); in SQL that is "ended_at IS NULL and taken_at <= now".
    ongoing = Trip.ended_at.is_(None) if taken_at <= datetime.now(UTC) else false()
    return await db.scalar(
        select(Trip)
        .join(Device, Device.id == Trip.device_id)
        .join(Entity, Entity.id == Device.entity_id)
        .where(Entity.user_id == user.id, Trip.started_at <= taken_at, or_(Trip.ended_at >= taken_at, ongoing))
        .order_by(Trip.started_at.desc())
        .limit(1),
    )


async def _place_photo(
    request: Request,
    db: AsyncSession,
    user: User,
    trip: Trip | Literal["auto"] | None,
    file: UploadFile,
    sha256: str,
    taken_at: datetime | None,
    taken_on: date | None,
    lat: float | None,
    lon: float | None,
    store: Callable[[Place], Awaitable[dict[str, Any]]],
) -> PhotoOut:
    """Attach the medium to the nearest Place on the Trip (no Trip: on no Trip) or create one; ``store`` writes its file.

    ``trip="auto"`` picks the Trip by Capture time, see ``_trip_at``.
    """
    if lat is None or lon is None or (lat == 0 and lon == 0):  # phones write 0/0 without a fix
        raise HTTPException(422, "no GPS position in this photo or video")

    dup = (
        await db.execute(
            select(PlaceMedia.public_id, Place.public_id)
            .join(Place, Place.id == PlaceMedia.place_id)
            .where(PlaceMedia.user_id == user.id, _same_photo(sha256, taken_at, lat, lon)),
        )
    ).first()
    if dup:
        media_pid, place_pid = dup
        return PhotoOut(status="duplicate", place_id=place_pid, media_id=media_pid, trip_id=None)

    if isinstance(trip, str):  # "auto"
        trip = await _trip_at(db, user, taken_at)
    candidates = select(Place)
    if trip is None:
        candidates = candidates.where(Place.user_id == user.id, ~Place.trips.any())
    else:
        candidates = candidates.join(place_trips_t, place_trips_t.c.place_id == Place.id).where(
            place_trips_t.c.trip_id == trip.id
        )
    places = (await db.scalars(candidates)).all()

    def dist_m(p: Place) -> float:
        return haversine_km(lat, lon, p.lat, p.lon) * 1000

    place = min(places, key=dist_m, default=None)
    status = "attached"
    if place is None or dist_m(place) > ATTACH_RADIUS_M:
        # Without an EXIF wall-clock date (videos, photos without EXIF time): the Capture time or
        # the upload time, local by the lon/15 estimate.
        day = taken_on or solar_date(taken_at or datetime.now(UTC), lon)
        label = await anyio.to_thread.run_sync(nearest_label, lat, lon)
        place = Place(
            public_id=gen_public_id(prefix="plc"),  # the folder name, before the INSERT
            user_id=user.id,
            name=default_name(day, request.headers.get("accept-language"), label),
            place_category="POI",
            lat=lat,
            lon=lon,
            trips=[trip] if trip else [],
        )
        status = "created"

    # File before the Place's INSERT: a video's ffmpeg run must not hold SQLite's write lock.
    m = PlaceMedia(user_id=user.id, filename_original=file.filename or "unknown", **await store(place))
    if status == "created":
        db.add(place)
        try:
            await db.flush()  # place.id for the media row; rolled back unless commit_new commits
        except Exception:
            media_utils.remove_new(media_utils.path(place, m))
            raise
    m.place_id = place.id
    await media_utils.commit_new(db, place, m)
    trip_id = trip.public_id if trip else None
    logger.info(
        "trip_photo_upload",
        extra={
            "user_id": user.id,
            "trip_id": str(trip_id) if trip_id else None,
            "place_id": str(place.public_id),
            "status": status,
        },
    )
    return PhotoOut(status=status, place_id=place.public_id, media_id=m.public_id, trip_id=trip_id)


@router.post("/trips/{trip_id}/media/known-hashes", response_model=KnownHashesOut)
@limiter.limit("60/minute;600/hour")  # one call per picked batch of up to 1000 photos
async def known_hashes(
    request: Request,
    trip_id: PrefixUUID,
    body: KnownHashesIn,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """``POST /media/known-hashes`` behind a Trip ownership check."""
    await own_trip(db, user, trip_id)
    return await _known_hashes(db, user, body)


@router.post("/media/known-hashes", response_model=KnownHashesOut)
@limiter.limit("60/minute;600/hour")  # one call per picked batch of up to 1000 photos
async def known_hashes_for_user(
    request: Request,
    body: KnownHashesIn,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """The input hashes already stored in this user's Place media, for the upload pre-check.

    A hash counts as known when its original is stored, or when its capture matches a stored
    medium the way the upload's duplicate check does (same Capture time, exactly the same position).
    """
    return await _known_hashes(db, user, body)


async def _known_hashes(db: AsyncSession, user: User, body: KnownHashesIn) -> KnownHashesOut:
    known = set(
        await db.scalars(
            select(PlaceMedia.sha256_original).where(
                PlaceMedia.user_id == user.id,
                PlaceMedia.sha256_original.in_(body.hashes),
            ),
        )
    )

    def capture_times() -> dict[str, datetime | None]:
        # Without an EXIF offset each capture looks up its Town: keep the event loop free.
        return {
            c.sha256: media_clean.capture_time(
                c.datetime_original, c.offset_time_original, c.subsec_time_original, c.lat, c.lon
            )
            for c in body.captures
        }

    times = await anyio.to_thread.run_sync(capture_times)
    rows = await db.execute(
        select(PlaceMedia.taken_at, PlaceMedia.lat, PlaceMedia.lon).where(
            PlaceMedia.user_id == user.id,
            PlaceMedia.taken_at.in_({t for t in times.values() if t}),
        ),
    )
    # Same rule as _same_photo, matched in Python: one query for all captures. SQLite returns naive UTC datetimes.
    stored = {(t if t.tzinfo else t.replace(tzinfo=UTC), lat, lon) for t, lat, lon in rows}
    known |= {c.sha256 for c in body.captures if (times[c.sha256], c.lat, c.lon) in stored}
    inputs = dict.fromkeys([*body.hashes, *times])
    return KnownHashesOut(known=[h for h in inputs if h in known])
