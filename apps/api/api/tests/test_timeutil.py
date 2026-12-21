from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone

import pytest
from tracker_core.timeutil import align_tz, as_utc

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
