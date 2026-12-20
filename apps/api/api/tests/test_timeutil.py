from datetime import UTC, datetime, timedelta, timezone

import pytest
from tracker_core.timeutil import as_utc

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
