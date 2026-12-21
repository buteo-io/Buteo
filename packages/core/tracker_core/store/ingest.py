"""Shared device authorization and persistence for GPS ingest.

The OsmAnd/OwnTracks HTTP ingest and the Codec8 TCP ingest parse incoming data into
:class:`PositionData` objects, call :func:`authorize` with the device IMEI and
then :func:`ingest_fixes` to persist them.  Neither parser needs to know about
tenants or the ORM schema; each maps :class:`AuthStatus` onto its transport.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from math import asin, cos, radians, sin, sqrt

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from tracker_core.store.models import Device, Position
from tracker_core.store.tenant_db_manager import get_tenant_by_imei, tenant_db_manager
from tracker_core.timeutil import as_utc

logger = logging.getLogger(__name__)

# One lock per (tenant, device): the dedupe check and the insert must not interleave.
# shortcut: in-process only, correct while one ingest process writes positions; if ingest is
# scaled to several processes, add a unique (device_id, time_id, lon, lat) index instead.
_device_locks: dict[tuple[str, int], asyncio.Lock] = {}

# Spike filter constants (strict isolated-spike rule)
MAX_NEIGHBOR_GAP_S = 900  # 15 minutes
SPIKE_LEG_MIN_M = 10_000  # 10 km minimum for each leg
RETURN_NEAR_MAX_M = 1_500  # 1.5 km max for A-C distance
EARTH_KM = 6371.0088


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in kilometers."""
    rlat1, rlat2 = radians(lat1), radians(lat2)
    dlat = rlat2 - rlat1
    dlon = radians(lon2 - lon1)
    h = sin(dlat / 2) ** 2 + cos(rlat1) * cos(rlat2) * sin(dlon / 2) ** 2
    return 2 * EARTH_KM * asin(sqrt(h))


def _is_isolated_spike(a: PositionData, b: PositionData, c: PositionData, device_id: int | None = None) -> bool:
    """Check if middle point B is an isolated spike (A->B->C out-and-back).

    Drop B only if:
    - Both gaps short (<=15 min)
    - Both legs far (>=10 km)
    - A and C close again (<=1.5 km)
    """
    a_utc = as_utc(a.time_id)
    b_utc = as_utc(b.time_id)
    c_utc = as_utc(c.time_id)

    dt_ab = (b_utc - a_utc).total_seconds()
    dt_bc = (c_utc - b_utc).total_seconds()

    if dt_ab <= 0 or dt_bc <= 0:
        return False

    if dt_ab > MAX_NEIGHBOR_GAP_S or dt_bc > MAX_NEIGHBOR_GAP_S:
        return False

    dist_ab = _haversine_km(a.lat, a.lon, b.lat, b.lon) * 1000
    dist_bc = _haversine_km(b.lat, b.lon, c.lat, c.lon) * 1000
    dist_ac = _haversine_km(a.lat, a.lon, c.lat, c.lon) * 1000

    if dist_ab < SPIKE_LEG_MIN_M or dist_bc < SPIKE_LEG_MIN_M:
        return False

    if dist_ac > RETURN_NEAR_MAX_M:
        return False

    logger.info(
        "spike_filtered",
        extra={
            "device_id": device_id,
            "b_time": b.time_id.isoformat(),
            "dist_ab_m": round(dist_ab),
            "dist_bc_m": round(dist_bc),
            "dist_ac_m": round(dist_ac),
        },
    )
    return True


@dataclass
class PositionData:
    """Protocol-agnostic representation of a single GPS fix."""

    time_id: datetime
    lat: float
    lon: float
    altitude: float | None = None
    speed: float | None = None  # km/h
    satellites: int | None = None


async def store_positions(
    db: AsyncSession,
    device_id: int,
    fixes: list[PositionData],
) -> int:
    """Persist *fixes* and update :attr:`Device.last_seen_at`.

    Applies isolated spike filter: removes middle point B from A->B->C pattern
    when both legs are far (>=10km) but A and C are close again (<=1.5km),
    with short gaps (<=15min) on both sides.

    Skips fixes identical (time, lon, lat) to one already stored for the
    device or earlier in the batch, so a resent batch (e.g. Codec8 after a
    lost ACK) is not stored twice.

    Returns the number of new non-filtered rows written.  Caller is
    responsible for opening the session; this function commits it.
    """
    if not fixes:
        return 0

    times = [as_utc(f.time_id) for f in fixes]
    stored = await db.execute(
        select(Position.time_id, Position.lon, Position.lat).where(
            Position.device_id == device_id,
            # IN, not BETWEEN: one bogus far-past timestamp must not load the whole history.
            Position.time_id.in_(times),
        ),
    )
    seen = {(as_utc(t), lon, lat) for t, lon, lat in stored}
    new_fixes: list[PositionData] = []
    for fix, t in zip(fixes, times, strict=True):
        key = (t, fix.lon, fix.lat)
        if key not in seen:
            seen.add(key)
            new_fixes.append(fix)
    if not new_fixes:
        return 0
    fixes = new_fixes

    # Sort incoming fixes by time
    sorted_fixes = sorted(fixes, key=lambda f: f.time_id)

    # Query last 2 persisted non-filtered positions for spike detection with lookback
    prev_positions = (
        await db.scalars(
            select(Position)
            .where(Position.device_id == device_id, Position.is_filtered.is_(False))
            .order_by(Position.time_id.desc())
            .limit(2),
        )
    ).all()
    # Reverse to get chronological order (oldest first)
    prev_positions = list(reversed(prev_positions))

    # Convert prev_positions to PositionData style for the rolling window
    prev_data = [
        PositionData(
            time_id=p.time_id,
            lat=p.lat,
            lon=p.lon,
            altitude=p.altitude,
            speed=p.speed,
            satellites=p.satellites,
        )
        for p in prev_positions
    ]

    # Build rolling window: [prev1, prev2, new1, new2, ...]
    window: list[PositionData] = prev_data + sorted_fixes

    # Track positions to mark as filtered
    skip_indices: set[int] = set()
    delete_ids: list[int] = []

    # Check each potential middle point (skip first two which are lookback)
    for i in range(2, len(window)):
        a = window[i - 2]
        b = window[i - 1]
        c = window[i]

        if _is_isolated_spike(a, b, c, device_id):
            b_index = i - 1
            if b_index < len(prev_positions):
                # b is a persisted position - mark for update to is_filtered = True
                delete_ids.append(prev_positions[b_index].id)
                skip_indices.add(b_index)
            else:
                # b is in the new batch - skip adding it (actually, we will add it with is_filtered=True)
                skip_indices.add(b_index)

    # Build Position rows, setting is_filtered to True for spikes
    rows = []
    first_valid_idx = len(prev_positions)
    for i, fix in enumerate(sorted_fixes):
        actual_index = first_valid_idx + i
        is_f = actual_index in skip_indices
        rows.append(
            Position(
                device_id=device_id,
                time_id=fix.time_id,
                lat=fix.lat,
                lon=fix.lon,
                altitude=fix.altitude,
                speed=fix.speed,
                satellites=fix.satellites,
                is_filtered=is_f,
            ),
        )

    # Add new positions first
    if rows:
        db.add_all(rows)

    # Mark persisted spike positions as filtered
    for pos_id in delete_ids:
        pos = await db.get(Position, pos_id)
        if pos:
            pos.is_filtered = True

    # Update last_seen_at to latest valid position
    valid_rows = [row for row in rows if not row.is_filtered]
    last_ts = max(row.time_id for row in valid_rows) if valid_rows else max(fix.time_id for fix in fixes)

    device = await db.get(Device, device_id)
    if device:
        device.last_seen_at = last_ts

    await db.commit()
    return len(valid_rows)


class AuthStatus(StrEnum):
    OK = "ok"
    # IMEI not routed in the identity DB, tenant inactive, or tenant lacks can_write.
    UNKNOWN_TENANT = "unknown_tenant"
    # IMEI routed to a tenant, but that tenant DB has no matching Device row.
    UNKNOWN_DEVICE = "unknown_device"
    REVOKED = "revoked"


@dataclass(frozen=True)
class DeviceAuth:
    """Outcome of :func:`authorize`. ``tenant_id`` and ``device_id`` are set only when OK."""

    status: AuthStatus
    tenant_id: str | None = None
    device_id: int | None = None


async def authorize(imei: str) -> DeviceAuth:
    """Resolve *imei* to its tenant and active device."""
    tenant_id = await get_tenant_by_imei(imei)
    if not tenant_id:
        return DeviceAuth(AuthStatus.UNKNOWN_TENANT)
    async with tenant_db_manager.get_tenant_session(tenant_id) as db:
        device = await db.scalar(select(Device).where(Device.imei == imei))
    if device is None:
        return DeviceAuth(AuthStatus.UNKNOWN_DEVICE)
    if device.revoked_at is not None:
        return DeviceAuth(AuthStatus.REVOKED)
    return DeviceAuth(AuthStatus.OK, tenant_id, device.id)


async def ingest_fixes(auth: DeviceAuth, fixes: list[PositionData]) -> int:
    """Store *fixes* for an authorized device in its tenant DB. Returns new rows written.

    Takes the :class:`DeviceAuth` rather than the IMEI so a long-lived Codec8
    connection authorizes once at handshake, not on every packet.
    """
    if auth.status is not AuthStatus.OK:
        raise ValueError(f"ingest_fixes needs an OK DeviceAuth, got {auth.status}")
    lock = _device_locks.setdefault((auth.tenant_id, auth.device_id), asyncio.Lock())
    async with lock, tenant_db_manager.get_tenant_session(auth.tenant_id) as db:
        return await store_positions(db, auth.device_id, fixes)
