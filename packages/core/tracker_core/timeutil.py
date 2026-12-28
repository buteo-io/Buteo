"""Datetime helpers."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from tracker_core.store.models import Trip

# Days start at 04:00 local, so a photo after midnight stays on the evening's day.
# Mirrored by DAY_START_H in apps/web/src/lib/days.ts.
DAY_START = timedelta(hours=4)


def solar_offset(lon: float) -> timedelta:
    """Rough local offset from longitude: 1 h per 15°, so no timezone lookup is needed."""
    return timedelta(hours=lon / 15)


def solar_date(at: datetime, lon: float) -> date:
    """Local calendar date of UTC ``at`` at longitude ``lon``, by the solar offset lon/15 h."""
    return (as_utc(at) + solar_offset(lon)).date()


def nights_spanned(start: datetime, end: datetime, lon: float) -> int:
    """How many local 02:00 instants (by :func:`solar_offset`) lie in ``[start, end]``, both inclusive."""
    offset = solar_offset(lon)
    local_start, local_end = start + offset, end + offset
    cursor = local_start.replace(hour=2, minute=0, second=0, microsecond=0)
    if cursor < local_start:
        cursor += timedelta(days=1)
    nights = 0
    while cursor <= local_end:
        nights += 1
        cursor += timedelta(days=1)
    return nights


def trip_end(trip: Trip, now: datetime) -> datetime:
    """The Trip's end, or ``now`` while ongoing, with ``now`` matched to the stored awareness (SQLite: naive)."""
    return trip.ended_at if trip.ended_at is not None else align_tz(now, trip.started_at)


def as_utc(dt: datetime | None) -> datetime | None:
    """Return ``dt`` as an aware UTC datetime. Naive input (SQLite) is taken to be UTC."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def align_tz(dt: datetime, reference: datetime) -> datetime:
    """Give ``dt`` the same tz-awareness as ``reference``. Naive means UTC (SQLite).

    Aware ``dt`` against a naive reference becomes naive UTC; naive ``dt`` against an
    aware reference gets UTC attached.
    """
    if reference.tzinfo is None and dt.tzinfo is not None:
        return dt.astimezone(UTC).replace(tzinfo=None)
    if reference.tzinfo is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt
