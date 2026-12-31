"""Stored distance, moving time and simplified track per Trip (``trip_summaries``).

Computed on first read and kept while the Trip's fingerprint still matches:
:data:`VERSION`, its device, its window, and the count and highest id of the unfiltered positions in
that window. Ids only grow, so a late position raises the highest id; a deleted
position or a spike-filter flip lowers the count. So the write paths (ingest,
position delete, trip edit) never have to invalidate anything.

Ongoing Trips use the same path with the window ending "now".
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import and_, func, literal, select
from sqlalchemy.ext.asyncio import AsyncSession

from tracker_core import analytics
from tracker_core.queries import iter_positions
from tracker_core.store.models import Position, Trip, TripSummary
from tracker_core.timeutil import align_tz, as_utc, trip_end

logger = logging.getLogger(__name__)

TRACK_THIN_M = 25.0  # drop points closer than this to the last kept one, before Douglas-Peucker
TRACK_TOLERANCE_M = 20.0
TRACK_MAX_POINTS = 2000
# Part of the fingerprint: bump when the computation or the constants above change, so stored rows refresh.
VERSION = 2  # 2: distance ignores stationary jitter (analytics.STAY_RADIUS_M)


@dataclass(frozen=True)
class Summary:
    distance_km: float
    moving_s: int
    track: list[list[float]]  # [lon, lat], 5 decimals, time order


async def fresh_summaries(db: AsyncSession, trips: Sequence[Trip]) -> dict[int, Summary]:
    """Return the summary of each Trip by ``Trip.id``, recomputing and storing the stale ones.

    A Trip whose computation fails is missing from the result; storing is best-effort.
    """
    if not trips:
        return {}
    now = align_tz(datetime.now(tz=UTC), trips[0].started_at)
    ends = {t.id: trip_end(t, now) for t in trips}
    fingerprints = await _fingerprints(db, trips, now)
    stored = {s.trip_id: s for s in (await db.scalars(select(TripSummary).where(TripSummary.trip_id.in_(ends)))).all()}

    out: dict[int, Summary] = {}
    recomputed: list[int] = []
    for t in trips:
        row = stored.get(t.id)
        if row is not None and row.fingerprint == fingerprints[t.id]:
            out[t.id] = Summary(row.distance_km, row.moving_s, row.track)
            continue
        try:
            out[t.id] = await _compute(db, t.device_id, t.started_at, ends[t.id])
        except Exception:
            logger.exception("trip_summary_failed", extra={"trip_id": str(t.public_id)})
            continue
        recomputed.append(t.id)

    # Write only after computing all: a pending row would autoflush on the next read and hold
    # SQLite's write lock (blocking ingest) while the remaining Trips are computed.
    for tid in recomputed:
        s, row = out[tid], stored.get(tid) or TripSummary(trip_id=tid)
        row.distance_km, row.moving_s, row.track, row.fingerprint = (
            s.distance_km,
            s.moving_s,
            s.track,
            fingerprints[tid],
        )
        db.add(row)
    if recomputed:
        try:
            await db.commit()
        except Exception:
            # e.g. a concurrent request stored the same Trip first; the next read retries.
            logger.warning("trip_summary_store_failed", exc_info=True)
            await db.rollback()
    return out


async def _fingerprints(db: AsyncSession, trips: Sequence[Trip], now: datetime) -> dict[int, str]:
    """One grouped query over all ``trips``, served by ``ix_positions_device_time_id``."""
    end = func.coalesce(Trip.ended_at, literal(now, Trip.ended_at.type))  # SQL twin of timeutil.trip_end
    rows = await db.execute(
        select(Trip.id, func.count(Position.id), func.max(Position.id))
        .select_from(Trip)
        .outerjoin(
            Position,
            and_(
                Position.device_id == Trip.device_id,
                Position.is_filtered.is_(False),
                Position.time_id >= Trip.started_at,
                Position.time_id <= end,
            ),
        )
        .where(Trip.id.in_([t.id for t in trips]))
        .group_by(Trip.id),
    )
    counts = {tid: (n, max_id) for tid, n, max_id in rows}
    # shortcut: SQLite may reuse the highest rowid after it is deleted; a delete of the newest position
    # followed by a late fix in the same window before the next read goes unnoticed. Postgres never reuses ids.
    return {
        t.id: "|".join(
            str(v)
            for v in (
                VERSION,
                t.device_id,
                as_utc(t.started_at).isoformat(),
                t.ended_at and as_utc(t.ended_at).isoformat(),
                *counts[t.id],
            )
        )
        for t in trips
    }


async def _compute(db: AsyncSession, device_id: int, start: datetime, end: datetime) -> Summary:
    totals = analytics.TrackTotals()
    thinned: list[tuple[float, float]] = []
    last = None
    async for p in iter_positions(db, device_id, start, end):
        totals.add(p)
        last = (p.lon, p.lat)
        if not thinned or analytics.haversine_km(thinned[-1][1], thinned[-1][0], p.lat, p.lon) * 1000 >= TRACK_THIN_M:
            thinned.append(last)
    if last is not None and thinned[-1] != last:
        thinned.append(last)
    track = analytics.simplify_track(thinned, TRACK_TOLERANCE_M, TRACK_MAX_POINTS)
    return Summary(totals.distance_km, totals.moving_s, [[round(lon, 5), round(lat, 5)] for lon, lat in track])
