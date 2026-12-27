from __future__ import annotations

from datetime import UTC, date, datetime, timedelta, timezone

import pytest
from tracker_core.timeutil import align_tz, as_utc, solar_date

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
