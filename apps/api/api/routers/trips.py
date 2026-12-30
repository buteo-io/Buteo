"""User-created trips. Owner derived through device.user_id."""

from __future__ import annotations

import logging
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from tracker_core import analytics
from tracker_core.features import Feature
from tracker_core.overnight_service import detect_stays
from tracker_core.queries import MAX_ANALYTICS_POINTS, iter_positions, positions_in_window_capped
from tracker_core.store.ids import PrefixUUID
from tracker_core.store.models import (
    Device,
    OvernightSpot,
    OvernightSpotMedia,
    Place,
    PlaceMedia,
    Trip,
    User,
)
from tracker_core.store.models import place_trips as place_trips_t
from tracker_core.timeutil import align_tz, as_utc, trip_end
from tracker_core.trip_summary_service import fresh_summaries

from .. import media_utils
from ..deps import current_user, get_db, require_feature
from ..ownership import own_device, own_media, own_trip, trips_of
from ..schemas import PositionOut, UTCModel
from .analytics import attachment_headers
from .places import PlaceOut, place_out

logger = logging.getLogger(__name__)

router = APIRouter()


class TripIn(UTCModel):
    device_id: PrefixUUID
    name: str = Field(min_length=1, max_length=200)
    description: str | None = None
    started_at: datetime
    # ``None`` => ongoing. Effective end is "now" until the trip is closed.
    ended_at: datetime | None = None


class TripUpdateIn(UTCModel):
    """Partial update for ``PATCH /trips/{id}``.

    Every field is optional; only the keys actually present in the JSON
    body are touched. ``ended_at`` is tri-state by design: a missing key
    leaves the trip alone, an explicit ``null`` reopens an ended trip, an
    explicit timestamp closes it.
    """

    model_config = ConfigDict(extra="forbid")

    device_id: PrefixUUID | None = None
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    started_at: datetime | None = None
    ended_at: datetime | None = None
    # A photo of the caller's; ``null`` clears it.
    cover_media_id: PrefixUUID | None = None


class TripSummaryOut(BaseModel):
    distance_km: float  # same as GET /trips/{id}/stats
    moving_s: int  # same as GET /trips/{id}/stats
    photos: int  # media of the Trip's Places + media of its Overnight spots
    # Saved spots of the Trip and the sum of their nights; None = detection never ran.
    overnight_spots: int | None
    nights: int | None


class TripOut(UTCModel):
    id: PrefixUUID
    device_id: PrefixUUID
    name: str
    description: str | None
    started_at: datetime
    ended_at: datetime | None
    cover_media_id: PrefixUUID | None = None
    # Only on GET /trips; None there only if computing it failed.
    summary: TripSummaryOut | None = None


class TrackOut(BaseModel):
    trip_id: PrefixUUID
    points: list[tuple[float, float]]  # [lon, lat], 5 decimals, time order


class TripStats(BaseModel):
    distance_km: float
    duration_s: int
    moving_s: int
    max_speed_kmh: float
    avg_speed_kmh: float
    moving_avg_speed_kmh: float
    overnights: int
    points: int


def _out(t: Trip, device_pid: PrefixUUID, covers: set[str]) -> TripOut:
    return TripOut(
        id=t.public_id,
        device_id=device_pid,
        name=t.name,
        description=t.description,
        started_at=t.started_at,
        ended_at=t.ended_at,
        cover_media_id=t.cover_media_id if t.cover_media_id in covers else None,
    )


def _check_window(started_at: datetime, ended_at: datetime | None) -> None:
    # Body values are aware, stored ones naive on SQLite.
    if ended_at is not None and as_utc(ended_at) <= as_utc(started_at):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "ended_at must be after started_at",
        )


async def _live_covers(db: AsyncSession, trips: list[Trip]) -> set[str]:
    """Covers still pointing at an existing image. No FK guards ``cover_media_id``, so a deleted one reads as none."""
    ids = {t.cover_media_id for t in trips if t.cover_media_id}
    if not ids:
        return set()
    q = select(PlaceMedia.public_id).where(PlaceMedia.public_id.in_(ids), PlaceMedia.media_type == "image")
    q = q.union_all(
        select(OvernightSpotMedia.public_id).where(
            OvernightSpotMedia.public_id.in_(ids), OvernightSpotMedia.media_type == "image"
        ),
    )
    return set((await db.scalars(q)).all())


async def _commit_or_409_ongoing(db: AsyncSession) -> None:
    """Commit; map the partial-unique violation to 409 (already ongoing)."""
    try:
        await db.commit()
    except IntegrityError as e:
        await db.rollback()
        if "ux_trips_one_ongoing_per_device" in str(
            e.orig,
        ) or "UNIQUE constraint failed: trips.device_id" in str(e.orig):
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "Device already has an ongoing trip. End it before starting another.",
            ) from e
        raise


async def _own_trips(db: AsyncSession, user: User) -> list[tuple[Trip, PrefixUUID]]:
    """Every trip across all devices owned by the caller, newest first."""
    stmt = trips_of(user).add_columns(Device.public_id).order_by(Trip.started_at.desc())
    return [(t, dpid) for t, dpid in (await db.execute(stmt)).all()]


async def _summaries(db: AsyncSession, trips: list[Trip]) -> dict[int, TripSummaryOut]:
    """Summary per ``Trip.id``: stored distance/moving time, plus counts grouped over all trips at once."""
    ids = [t.id for t in trips]
    detected = {t.id for t in trips if t.overnights_detected_at is not None}
    summaries = await fresh_summaries(db, trips)
    # A Place linked to several Trips counts in each of them.
    place_photos = dict(
        (
            await db.execute(
                select(place_trips_t.c.trip_id, func.count(PlaceMedia.id))
                .join(PlaceMedia, PlaceMedia.place_id == place_trips_t.c.place_id)
                .where(place_trips_t.c.trip_id.in_(ids))
                .group_by(place_trips_t.c.trip_id),
            )
        ).all(),
    )
    spot_photos = dict(
        (
            await db.execute(
                select(OvernightSpot.trip_id, func.count(OvernightSpotMedia.id))
                .join(OvernightSpotMedia, OvernightSpotMedia.overnight_spot_id == OvernightSpot.id)
                .where(OvernightSpot.trip_id.in_(ids))
                .group_by(OvernightSpot.trip_id),
            )
        ).all(),
    )
    spots = {
        tid: (n, nights)
        for tid, n, nights in (
            await db.execute(
                select(OvernightSpot.trip_id, func.count(), func.sum(OvernightSpot.nights_count))
                .where(OvernightSpot.trip_id.in_(ids))
                .group_by(OvernightSpot.trip_id),
            )
        ).all()
    }
    out = {}
    for tid, s in summaries.items():
        n, nights = spots.get(tid, (0, 0))
        out[tid] = TripSummaryOut(
            distance_km=s.distance_km,
            moving_s=s.moving_s,
            photos=place_photos.get(tid, 0) + spot_photos.get(tid, 0),
            overnight_spots=n if tid in detected else None,
            nights=nights if tid in detected else None,
        )
    return out


@router.get("/trips", response_model=list[TripOut])
async def list_trips(
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """Return every trip across all devices owned by the caller, newest first, each with its ``summary``."""
    rows = await _own_trips(db, user)
    covers = await _live_covers(db, [t for t, _ in rows])
    # Built first: a failed summary rolls the session back.
    outs = [(t.id, _out(t, dpid, covers)) for t, dpid in rows]
    try:
        summaries = await _summaries(db, [t for t, _ in rows])
    except Exception:
        logger.exception("trip_summaries_failed", extra={"user_id": user.id})
        await db.rollback()
        summaries = {}
    for tid, o in outs:
        o.summary = summaries.get(tid)
    logger.debug("list_trips", extra={"user_id": user.id, "count": len(rows)})
    return [o for _, o in outs]


@router.get("/tracks", response_model=list[TrackOut])
async def list_tracks(
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """Simplified track of every trip of the caller, for the overview map. Newest trip first.

    At most ~2000 ``[lon, lat]`` points per trip, in time order. A trip whose track
    could not be computed is left out.
    """
    trips = [t for t, _ in await _own_trips(db, user)]
    # Read before computing: a failed store rolls the session back and expires the trips.
    ids = [(t.id, t.public_id) for t in trips]
    summaries = await fresh_summaries(db, trips)
    logger.debug("list_tracks", extra={"user_id": user.id, "count": len(summaries)})
    return [TrackOut(trip_id=pid, points=summaries[tid].track) for tid, pid in ids if tid in summaries]


@router.post("/trips", response_model=TripOut)
async def create_trip(
    body: TripIn,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_feature(Feature.CAN_WRITE)),
):
    """Create a new trip on one of the caller's devices.

    Errors:
        404: ``device_id`` is unknown or owned by somebody else.
        400: ``ended_at`` is not after ``started_at``.
    """
    d = await own_device(db, user, body.device_id)
    _check_window(body.started_at, body.ended_at)
    t = Trip(
        device_id=d.id,
        name=body.name,
        description=body.description,
        started_at=body.started_at,
        ended_at=body.ended_at,
    )
    db.add(t)
    await _commit_or_409_ongoing(db)
    await db.refresh(t)
    logger.info("trip_create", extra={"user_id": user.id, "trip_id": str(t.public_id), "trip_name": body.name})
    return _out(t, d.public_id, set())


@router.patch("/trips/{trip_id}", response_model=TripOut)
async def update_trip(
    trip_id: PrefixUUID,
    body: TripUpdateIn,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_feature(Feature.CAN_WRITE)),
):
    """Partial update of a trip. Only the fields present in the body change.

    Use cases this enables in one call: rename, edit description, move to
    a different device, extend the window, close (set ``ended_at``), or
    reopen (set ``ended_at: null``).
    """
    t, current_device = await own_trip(db, user, trip_id)
    # `model_fields_set` lets us tell missing-key vs explicit-null apart —
    # important for `ended_at: null` (reopen) vs absent (leave as-is).
    fields = body.model_fields_set
    target_device = current_device
    if "device_id" in fields:
        if body.device_id is None:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "device_id cannot be null")
        target_device = await own_device(db, user, body.device_id)
        t.device_id = target_device.id
    new_started = body.started_at if "started_at" in fields else t.started_at
    new_ended = body.ended_at if "ended_at" in fields else t.ended_at
    _check_window(new_started, new_ended)
    if "name" in fields:
        if body.name is None:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "name cannot be null")
        t.name = body.name
    if "description" in fields:
        t.description = body.description
    if "started_at" in fields:
        t.started_at = new_started
    if "ended_at" in fields:
        t.ended_at = new_ended
    if "cover_media_id" in fields:
        if body.cover_media_id is not None:
            m, _ = await own_media(db, user, body.cover_media_id)
            if m.media_type != "image":
                raise HTTPException(status.HTTP_400_BAD_REQUEST, "cover must be an image")
        t.cover_media_id = body.cover_media_id
    if fields & {"device_id", "started_at", "ended_at"}:
        # Positions changed: force a rescan, and stats fall back to live detection until then.
        t.overnights_last_checked_position_time = None
        t.overnights_detected_at = None
    await _commit_or_409_ongoing(db)
    await db.refresh(t)
    logger.info("trip_update", extra={"user_id": user.id, "trip_id": str(t.public_id), "fields": sorted(fields)})
    return _out(t, target_device.public_id, await _live_covers(db, [t]))


class TripEndIn(BaseModel):
    # Optional explicit end timestamp; defaults to "now" when omitted.
    ended_at: datetime | None = None


@router.post("/trips/{trip_id}/end", response_model=TripOut)
async def end_trip(
    trip_id: PrefixUUID,
    body: TripEndIn | None = None,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_feature(Feature.CAN_WRITE)),
):
    """Close an ongoing trip by setting ``ended_at``.

    Idempotent on already-closed trips: returns the current state. Validates
    that the chosen end is strictly after ``started_at``.
    """
    t, d = await own_trip(db, user, trip_id)
    if t.ended_at is not None:
        return _out(t, d.public_id, await _live_covers(db, [t]))
    end = (body.ended_at if body else None) or datetime.now(tz=UTC)
    end = align_tz(end, t.started_at)
    if end <= t.started_at:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "ended_at must be after started_at",
        )
    t.ended_at = end
    await db.commit()
    await db.refresh(t)
    logger.info("trip_end", extra={"user_id": user.id, "trip_id": str(trip_id)})
    return _out(t, d.public_id, await _live_covers(db, [t]))


@router.delete("/trips/{trip_id}", status_code=204)
async def delete_trip(
    trip_id: PrefixUUID,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_feature(Feature.CAN_WRITE)),
):
    """Delete a trip. 204 on success, 404 if not owned."""
    t, _ = await own_trip(db, user, trip_id)
    spots_stmt = await db.execute(
        select(OvernightSpot).where(OvernightSpot.trip_id == t.id),
    )
    spots = spots_stmt.scalars().all()
    await db.delete(t)
    await db.commit()
    for spot in spots:
        media_utils.purge(spot)
    logger.info("trip_delete", extra={"user_id": user.id, "trip_id": str(trip_id)})


@router.get("/trips/{trip_id}/stats", response_model=TripStats)
async def trip_stats(
    trip_id: PrefixUUID,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """Compute stats (distance, moving time, speed, overnights) for a trip window.

    For ongoing trips (``ended_at IS NULL``) the upper bound is "now".
    ``overnights`` counts the trip's saved overnight spots, i.e. what the map shows.
    """
    t, _ = await own_trip(db, user, trip_id)
    end = trip_end(t, datetime.now(tz=UTC))
    # Streamed like the stored summary on GET /trips, so no point cap and the same numbers.
    totals = analytics.TrackTotals()
    n = 0
    # Not scanned since creation or the last edit: count what the next scan would save, which needs the points.
    pts: list | None = [] if t.overnights_detected_at is None else None
    async for p in iter_positions(db, t.device_id, t.started_at, end):
        totals.add(p)
        n += 1
        if pts is not None:
            pts.append(p)
            if len(pts) > MAX_ANALYTICS_POINTS:
                # shortcut: the overnight scan is capped too and can't run on this trip, so report the saved
                # spots, which may predate a window or device edit; upgrade when the scan reads in chunks.
                pts = None
    distance, moving_s, max_speed = totals.distance_km, totals.moving_s, totals.max_speed_kmh
    duration = int((end - t.started_at).total_seconds())
    if pts is not None:
        # Accepted: protected spots outside the new window aren't counted until the next scan.
        overnights = len(detect_stays(pts))
    else:
        overnights = await db.scalar(select(func.count()).where(OvernightSpot.trip_id == t.id))
    logger.debug("trip_stats", extra={"user_id": user.id, "trip_id": str(trip_id), "points": n})
    return TripStats(
        distance_km=distance,
        duration_s=duration,
        moving_s=moving_s,
        max_speed_kmh=max_speed,
        avg_speed_kmh=distance / (duration / 3600) if duration > 0 else 0.0,
        moving_avg_speed_kmh=distance / (moving_s / 3600) if moving_s > 0 else 0.0,
        overnights=overnights,
        points=n,
    )


@router.get("/trips/{trip_id}/positions", response_model=list[PositionOut])
async def trip_positions(
    trip_id: PrefixUUID,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """Return every position recorded inside the trip's time window.

    For ongoing trips the upper bound is "now".
    """
    t, _ = await own_trip(db, user, trip_id)

    end = trip_end(t, datetime.now(tz=UTC))
    rows = await positions_in_window_capped(db, t.device_id, t.started_at, end)
    logger.debug("trip_positions", extra={"user_id": user.id, "trip_id": str(trip_id), "count": len(rows)})
    return [PositionOut.model_validate(p) for p in rows]


@router.get("/trips/{trip_id}/places", response_model=list[PlaceOut])
async def trip_places(
    trip_id: PrefixUUID,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """Return every place linked to this trip via the ``place_trips`` junction.

    Read-only inverse of ``PATCH /places/{id}`` with ``trip_ids``. Useful as a
    convenience query; the same set is also derivable client-side from the
    ``trip_ids`` field on each place.
    """
    t, _ = await own_trip(db, user, trip_id)
    # Query Place directly so the `trips` relationship is selectin-loaded for
    # serialisation; going via t.places would yield Place rows whose `trips`
    # is unloaded and would trigger sync IO inside place_out.
    rows = (
        await db.scalars(
            select(Place)
            .join(place_trips_t, place_trips_t.c.place_id == Place.id)
            .where(place_trips_t.c.trip_id == t.id),
        )
    ).all()
    logger.debug("trip_places", extra={"user_id": user.id, "trip_id": str(trip_id), "count": len(rows)})
    return [place_out(p) for p in rows]


@router.get("/trips/{trip_id}/export.gpx")
async def export_trip_gpx(
    trip_id: PrefixUUID,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """Export trip positions as a GPX file."""
    t, _ = await own_trip(db, user, trip_id)
    end = trip_end(t, datetime.now(tz=UTC))
    pts = await positions_in_window_capped(db, t.device_id, t.started_at, end)
    logger.info(
        "export_trip_gpx",
        extra={"user_id": user.id, "trip_id": str(trip_id), "points": len(pts)},
    )
    return StreamingResponse(
        analytics.to_gpx(pts, name=t.name),
        media_type="application/gpx+xml",
        headers=attachment_headers(f"{t.name}_export", "gpx"),
    )
