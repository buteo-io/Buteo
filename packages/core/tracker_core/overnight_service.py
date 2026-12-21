"""Overnight spot detection and persistence service."""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any, NamedTuple

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from tracker_core.store.models import (
    OvernightSpot,
    OvernightSpotMedia,
    Position,
    Trip,
    User,
    share_link_overnight_spots,
)

from . import analytics
from .queries import positions_in_window_capped
from .timeutil import align_tz, as_utc

logger = logging.getLogger(__name__)

_DEFAULT_NAME = re.compile(r"Overnight #(\d+)")


def _default_name(n: int) -> str:
    return f"Overnight #{n}"


@dataclass(frozen=True)
class SpotSnapshot:
    """The fields of a stored OvernightSpot that reconciliation reads."""

    id: int
    name: str
    lon: float
    lat: float
    nights_count: int
    last_stay_at: datetime


class DetectedOvernight(NamedTuple):
    lon: float
    lat: float
    nights_count: int
    last_stay_at: datetime


@dataclass(frozen=True)
class NewSpot:
    name: str
    lon: float
    lat: float
    nights_count: int
    last_stay_at: datetime


@dataclass
class ReconcilePlan:
    create: list[NewSpot] = field(default_factory=list)
    update: list[tuple[int, dict[str, Any]]] = field(default_factory=list)
    delete: list[int] = field(default_factory=list)


def reconcile(
    existing: list[SpotSnapshot],
    detected: list[DetectedOvernight],
    window: tuple[datetime, datetime],
    protected_ids: set[int],
) -> ReconcilePlan:
    """Decide which spots to create, update and delete. Pure: no DB, no I/O.

    Only spots whose last stay lies inside *window* can be matched. Any existing spot
    that is not matched and not in *protected_ids* is deleted.
    """
    start, end = window
    in_window = [s for s in existing if start <= s.last_stay_at <= end]
    # Number after spots that survive the out-of-window cleanup, not ones about to be deleted.
    survivors = [s for s in existing if s.id in protected_ids or start <= s.last_stay_at <= end]
    next_name_idx = max((int(m[1]) for s in survivors if (m := _DEFAULT_NAME.fullmatch(s.name))), default=0) + 1

    plan = ReconcilePlan()
    matched: set[int] = set()
    for d in detected:
        spot = _find_nearby_overnight_spot(in_window, d.lon, d.lat, matched)
        if spot:
            matched.add(spot.id)
            if spot.nights_count != d.nights_count or spot.last_stay_at != d.last_stay_at:
                plan.update.append((spot.id, {"nights_count": d.nights_count, "last_stay_at": d.last_stay_at}))
        else:
            # New spots are never matched by a later stay in the same scan.
            plan.create.append(NewSpot(_default_name(next_name_idx), d.lon, d.lat, d.nights_count, d.last_stay_at))
            next_name_idx += 1

    plan.delete = [s.id for s in existing if s.id not in matched and s.id not in protected_ids]
    return plan


def protected_spot_ids(spots: list[OvernightSpot], spots_with_media: set[int], shared_spot_ids: set[int]) -> set[int]:
    """Spots with user content (media, notes, rename) or selected in a share link are never auto-deleted."""
    return {
        s.id
        for s in spots
        if s.id in spots_with_media
        or s.id in shared_spot_ids
        or (s.notes or "").strip()
        or not _DEFAULT_NAME.fullmatch(s.name)
    }


@dataclass
class OvernightDetectResult:
    status: str
    created: int = 0
    updated: int = 0
    last_checked_position_time: datetime | None = None


async def detect_and_persist_overnights(
    db: AsyncSession,
    trip: Trip,
    user: User,
) -> OvernightDetectResult:
    """Detect overnight stops and persist as OvernightSpot records.

    Full-window rescan: always scans the entire trip window (started_at →
    effective end). Reconciles detected stops against existing DB rows —
    updating counts, creating new spots, and deleting spots that are unmatched
    (incl. outside the trip window) unless protected, see protected_spot_ids.
    Cooldown applies only to ongoing trips.
    """
    now = datetime.now(tz=UTC)
    # SQLite returns naive datetimes: match the stored values' awareness before comparing.
    scan_end = trip.ended_at if trip.ended_at is not None else align_tz(now, trip.started_at)

    latest_trip_position_time = await db.scalar(
        select(func.max(Position.time_id)).where(
            Position.device_id == trip.device_id,
            Position.is_filtered.is_(False),
            Position.time_id >= trip.started_at,
            Position.time_id <= scan_end,
        ),
    )
    if latest_trip_position_time is None:
        return OvernightDetectResult(status="up_to_date")

    marker = trip.overnights_last_checked_position_time

    # Closed trips: skip if marker already covers the latest position (window is fixed)
    if trip.ended_at is not None and marker is not None and latest_trip_position_time <= marker:
        return OvernightDetectResult(status="up_to_date", last_checked_position_time=marker)

    # Ongoing trips: cooldown to avoid expensive rescans on every open
    if (
        trip.ended_at is None
        and trip.overnights_detected_at is not None
        and marker is not None
        and latest_trip_position_time <= marker
        and (now - as_utc(trip.overnights_detected_at)).total_seconds() < analytics.OVERNIGHT_MIN_S
    ):
        return OvernightDetectResult(status="cooldown", last_checked_position_time=marker)

    # Full-window scan
    pts = await positions_in_window_capped(db, trip.device_id, trip.started_at, latest_trip_position_time)
    if not pts:
        return OvernightDetectResult(status="up_to_date", last_checked_position_time=marker)

    detected = detect_stays(pts)

    existing_spots = list((await db.scalars(select(OvernightSpot).where(OvernightSpot.trip_id == trip.id))).all())
    spots_with_media: set[int] = set()
    shared_spot_ids: set[int] = set()
    if existing_spots:
        ids = [s.id for s in existing_spots]
        spots_with_media = set(
            await db.scalars(
                select(OvernightSpotMedia.overnight_spot_id).where(OvernightSpotMedia.overnight_spot_id.in_(ids)),
            ),
        )
        # Any link, active or not: an inactive link can be re-activated.
        shared_spot_ids = set(
            await db.scalars(
                select(share_link_overnight_spots.c.overnight_spot_id).where(
                    share_link_overnight_spots.c.overnight_spot_id.in_(ids),
                ),
            ),
        )
    plan = reconcile(
        [
            SpotSnapshot(
                id=s.id, name=s.name, lon=s.lon, lat=s.lat, nights_count=s.nights_count, last_stay_at=s.last_stay_at
            )
            for s in existing_spots
        ],
        detected,
        (trip.started_at, scan_end),
        protected_spot_ids(existing_spots, spots_with_media, shared_spot_ids),
    )

    by_id = {s.id: s for s in existing_spots}
    for spot_id, changes in plan.update:
        # Explicit keys: a renamed key fails loudly instead of setattr silently not persisting.
        spot = by_id[spot_id]
        spot.nights_count = changes["nights_count"]
        spot.last_stay_at = changes["last_stay_at"]
    for new in plan.create:
        db.add(
            OvernightSpot(
                user_id=user.id,
                trip_id=trip.id,
                name=new.name,
                lon=new.lon,
                lat=new.lat,
                nights_count=new.nights_count,
                last_stay_at=new.last_stay_at,
            ),
        )
    # Each delete lazy-loads the media cascade (autoflush); all of it stays in this transaction.
    for spot_id in plan.delete:
        await db.delete(by_id[spot_id])

    marker_filter = (
        Trip.overnights_last_checked_position_time.is_(None)
        if marker is None
        else Trip.overnights_last_checked_position_time == marker
    )
    marker_update = await db.execute(
        update(Trip)
        .where(Trip.id == trip.id)
        .where(marker_filter)
        .values(
            overnights_detected_at=now,
            overnights_last_checked_position_time=latest_trip_position_time,
        ),
    )
    if marker_update.rowcount != 1:
        await db.rollback()
        return OvernightDetectResult(status="race_lost", last_checked_position_time=marker)

    await db.commit()

    return OvernightDetectResult(
        status="updated",
        created=len(plan.create),
        updated=len(plan.update),
        last_checked_position_time=latest_trip_position_time,
    )


def _count_nights(o: analytics.OvernightStop) -> int:
    offset = timedelta(hours=o.lon / 15.0)
    local_start = o.started_at + offset
    local_end = o.ended_at + offset
    cursor = local_start.replace(hour=2, minute=0, second=0, microsecond=0)
    if cursor < local_start:
        cursor += timedelta(days=1)
    nights = 0
    while cursor <= local_end:
        nights += 1
        cursor += timedelta(days=1)
    return max(1, nights)


def detect_stays(pts: list[Position]) -> list[DetectedOvernight]:
    """Overnight stays in *pts*: one per future overnight spot."""
    return _merge_consecutive_overnights(analytics.detect_overnights(pts))


def _merge_consecutive_overnights(
    overnights: list[analytics.OvernightStop],
) -> list[DetectedOvernight]:
    """Merge consecutive nights at same location. Each result is one stay, i.e. one overnight spot."""
    if not overnights:
        return []

    merged: list[tuple[float, float, int, datetime, datetime]] = []

    for o in overnights:
        o_nights = _count_nights(o)
        # Check if this overnight is at same location as previous
        if merged:
            prev_lon, prev_lat, prev_nights, prev_start, prev_end = merged[-1]
            dist_m = analytics.haversine_km(prev_lat, prev_lon, o.lat, o.lon) * 1000

            # If within radius AND consecutive (gap < 24h), merge
            gap_hours = (o.started_at - prev_end).total_seconds() / 3600
            if dist_m <= analytics.OVERNIGHT_RADIUS_M and gap_hours < 24:
                # Update last entry: average coords, increment nights, update end time
                new_nights = prev_nights + o_nights
                avg_lon = (prev_lon * prev_nights + o.lon * o_nights) / new_nights
                avg_lat = (prev_lat * prev_nights + o.lat * o_nights) / new_nights
                merged[-1] = (avg_lon, avg_lat, new_nights, prev_start, o.ended_at)
                continue

        # New location
        merged.append((o.lon, o.lat, o_nights, o.started_at, o.ended_at))

    return [DetectedOvernight(lon, lat, nights, ended_at) for lon, lat, nights, _, ended_at in merged]


def _find_nearby_overnight_spot(
    spots: list[SpotSnapshot],
    lon: float,
    lat: float,
    matched: set[int],
) -> SpotSnapshot | None:
    """Find the nearest not-yet-matched overnight spot within the overnight radius.

    Ties go to the last of equally distant spots (`<=`).
    """
    best: SpotSnapshot | None = None
    best_m = analytics.OVERNIGHT_RADIUS_M
    for s in spots:
        if s.id in matched:
            continue
        dist_m = analytics.haversine_km(s.lat, s.lon, lat, lon) * 1000
        if dist_m <= best_m:
            best, best_m = s, dist_m
    return best
