from __future__ import annotations

from datetime import UTC, date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from tracker_core.timeutil import DAY_START, align_tz, as_utc, nights_spanned, solar_date, solar_offset, trip_end

PLUS_2 = timezone(timedelta(hours=2))


@pytest.mark.parametrize(
    ("given", "expected"),
    [
        (None, None),
        (datetime(2025, 6, 1, 8, 0), datetime(2025, 6, 1, 8, 0, tzinfo=UTC)),
        (datetime(2025, 6, 1, 8, 0, tzinfo=UTC), datetime(2025, 6, 1, 8, 0, tzinfo=UTC)),
        (datetime(2025, 6, 1, 10, 0, tzinfo=PLUS_2), datetime(2025, 6, 1, 8, 0, tzinfo=UTC)),
    ],
    ids=["none", "naive", "utc", "plus_2"],
)
def test_as_utc(given, expected):
    result = as_utc(given)
    assert result == expected
    if expected is not None:
        # equality ignores offsets, so also pin the wall-clock fields and tzinfo
        assert result.tzinfo == UTC
        assert result.replace(tzinfo=None) == expected.replace(tzinfo=None)


NAIVE = datetime(2025, 6, 1, 8, 0)
AWARE = datetime(2025, 6, 1, 8, 0, tzinfo=UTC)
AWARE_PLUS_2 = datetime(2025, 6, 1, 10, 0, tzinfo=PLUS_2)


@pytest.mark.parametrize(
    ("dt", "reference", "expected"),
    [
        (NAIVE, NAIVE, NAIVE),
        (NAIVE, AWARE, AWARE),
        (AWARE, NAIVE, NAIVE),
        (AWARE, AWARE, AWARE),
        (AWARE_PLUS_2, NAIVE, NAIVE),  # converted to UTC, then stripped
        (AWARE_PLUS_2, AWARE, AWARE_PLUS_2),
    ],
    ids=["naive_naive", "naive_aware", "aware_naive", "aware_aware", "offset_to_naive_utc", "offset_kept_when_aware"],
)
def test_align_tz(dt, reference, expected):
    result = align_tz(dt, reference)
    assert result == expected
    assert result.tzinfo == expected.tzinfo
    assert result.replace(tzinfo=None) == expected.replace(tzinfo=None)


@pytest.mark.parametrize(
    ("at", "lon", "expected"),
    [
        (datetime(2026, 1, 1, 23, 30, tzinfo=UTC), 10.0, date(2026, 1, 2)),  # +40 min crosses midnight
        (datetime(2026, 1, 1, 23, 30, tzinfo=UTC), 5.0, date(2026, 1, 1)),  # +20 min does not
        (datetime(2026, 1, 2, 0, 30, tzinfo=UTC), -10.0, date(2026, 1, 1)),  # west: back to the day before
        (datetime(2026, 1, 2, 0, 30), -10.0, date(2026, 1, 1)),  # naive is UTC
        (datetime(2026, 1, 2, 2, 30, tzinfo=PLUS_2), 10.0, date(2026, 1, 2)),  # 00:30 UTC + 40 min
    ],
    ids=["east_next_day", "east_same_day", "west_prev_day", "naive", "offset_to_utc"],
)
def test_solar_date(at, lon, expected):
    assert solar_date(at, lon) == expected


ENDED_AT = datetime(2025, 6, 3, 8, 0)
NOW_AWARE = datetime(2025, 6, 2, 12, 0, tzinfo=UTC)


@pytest.mark.parametrize(
    ("started_at", "ended_at", "now", "expected"),
    [
        (NAIVE, ENDED_AT, NOW_AWARE, ENDED_AT),  # ended: now is ignored
        (NAIVE, None, NOW_AWARE, datetime(2025, 6, 2, 12, 0)),  # ongoing, SQLite: now made naive UTC
        (AWARE, None, NOW_AWARE, NOW_AWARE),  # ongoing, Postgres: now kept aware
        (AWARE, None, datetime(2025, 6, 2, 12, 0), NOW_AWARE),  # naive now gets UTC
    ],
    ids=["ended", "ongoing_naive_trip", "ongoing_aware_trip", "naive_now"],
)
def test_trip_end(started_at, ended_at, now, expected):
    result = trip_end(SimpleNamespace(started_at=started_at, ended_at=ended_at), now)
    assert result == expected
    assert result.tzinfo == expected.tzinfo


def test_solar_offset():
    assert solar_offset(15.0) == timedelta(hours=1)
    assert solar_offset(-7.5) == timedelta(minutes=-30)
    assert solar_offset(180.0) == timedelta(hours=12)


def utc(day, hour, minute=0):
    return datetime(2026, 1, day, hour, minute, tzinfo=UTC)


@pytest.mark.parametrize(
    ("start", "end", "lon", "expected"),
    [
        (utc(1, 20), utc(2, 8), 0.0, 1),  # crosses midnight and 02:00
        (utc(1, 20), utc(2, 1, 59), 0.0, 0),  # crosses midnight, stops before 02:00
        (utc(1, 2), utc(1, 2), 0.0, 1),  # exactly 02:00: start and end inclusive
        (utc(1, 2, 1), utc(2, 1, 59), 0.0, 0),  # just after to just before
        (utc(1, 20), utc(4, 8), 0.0, 3),
        (utc(1, 1), utc(1, 1), 15.0, 1),  # east: 01:00 UTC is 02:00 local
        (utc(1, 3), utc(1, 3), -15.0, 1),  # west: 03:00 UTC is 02:00 local
        (utc(1, 1), utc(1, 1), -15.0, 0),
        (utc(1, 14), utc(1, 14), 180.0, 1),  # +12 h: 02:00 next day local
        (utc(1, 14), utc(1, 14), -180.0, 1),  # -12 h: 02:00 same day local
        (utc(1, 14, 1), utc(2, 13, 59), -180.0, 0),  # just misses both 02:00s
        (datetime(2026, 1, 1, 20), datetime(2026, 1, 2, 8), 0.0, 1),  # naive works the same
    ],
)
def test_nights_spanned(start, end, lon, expected):
    assert nights_spanned(start, end, lon) == expected


@pytest.mark.parametrize(
    ("at", "expected"),
    [(utc(2, 3, 59), date(2026, 1, 1)), (utc(2, 4), date(2026, 1, 2))],
    ids=["before_day_start", "at_day_start"],
)
def test_day_start_cutoff(at, expected):
    assert solar_date(at - DAY_START, 0.0) == expected
