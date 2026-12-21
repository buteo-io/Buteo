"""Datetime helpers."""

from __future__ import annotations

from datetime import UTC, datetime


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
