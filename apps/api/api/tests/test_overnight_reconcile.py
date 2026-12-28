"""Pure overnight reconciliation rules (no DB)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from tracker_core.overnight_service import (
    DetectedOvernight,
    NewSpot,
    ReconcilePlan,
    SpotSnapshot,
    protected_spot_ids,
    reconcile,
)
from tracker_core.store.models import OvernightSpot

START = datetime(2025, 1, 1, 21, 0, tzinfo=UTC)
END = START + timedelta(days=3)
IN = START + timedelta(hours=9)
OUT = START - timedelta(days=5)
LATER = IN + timedelta(days=1)
M_LAT = 1 / 111_320  # degrees latitude per metre
FAR = 45.1  # ~11 km from the detected stays below


def spot(id: int, lat: float = 45.0, last: datetime = IN, name: str | None = None, nights: int = 1) -> SpotSnapshot:
    return SpotSnapshot(id, name or f"Overnight #{id}", 0.0, lat, nights, last)


def stay(lat: float = 45.0, nights: int = 1, last: datetime = IN) -> DetectedOvernight:
    return DetectedOvernight(0.0, lat, nights, last)


def new(n: int, lat: float = 45.0, nights: int = 1, last: datetime = IN) -> NewSpot:
    return NewSpot(f"Overnight #{n}", 0.0, lat, nights, last)


CASES = {
    "empty inputs": ([], [], set(), ReconcilePlan()),
    "no stays deletes unprotected spot": ([spot(1)], [], set(), ReconcilePlan(delete=[1])),
    "new stay is created": ([], [stay()], set(), ReconcilePlan(create=[new(1)])),
    "new name continues after highest default index": (
        [spot(4, FAR, OUT), spot(9, FAR, name="Lake")],
        [stay()],
        {4, 9},
        ReconcilePlan(create=[new(5)]),
    ),
    "matched spot is updated": (
        [spot(1, 45.0 + 50 * M_LAT)],
        [stay(nights=2, last=LATER)],
        set(),
        ReconcilePlan(update=[(1, {"nights_count": 2, "last_stay_at": LATER})]),
    ),
    "matched unchanged spot is left alone": ([spot(1)], [stay()], set(), ReconcilePlan()),
    "unmatched unprotected spot is deleted": ([spot(1), spot(2, FAR)], [stay()], set(), ReconcilePlan(delete=[2])),
    "unmatched protected spot is kept": ([spot(1), spot(2, FAR)], [stay()], {2}, ReconcilePlan()),
    "out-of-window unprotected spot is deleted, not matched, not counted for numbering": (
        [spot(1, last=OUT)],
        [stay()],
        set(),
        ReconcilePlan(create=[new(1)], delete=[1]),
    ),
    "unmatched in-window spot still counts for numbering": (
        [spot(3, FAR)],
        [stay()],
        set(),
        ReconcilePlan(create=[new(4)], delete=[3]),
    ),
    "out-of-window protected spot is kept, not matched": (
        [spot(1, last=OUT)],
        [stay()],
        {1},
        ReconcilePlan(create=[new(2)]),
    ),
    "window bounds are inclusive": (
        [spot(1, last=START), spot(2, FAR, last=END)],
        [stay(last=START), stay(FAR, last=END)],
        set(),
        ReconcilePlan(),
    ),
    "tie between equally distant spots goes to the last": (
        [spot(1, 45.0 + 100 * M_LAT), spot(2, 45.0 + 100 * M_LAT)],
        [stay()],
        set(),
        ReconcilePlan(delete=[1]),
    ),
    "nearest spot wins over earlier farther one": (
        [spot(1, 45.0 + 140 * M_LAT), spot(2, 45.0 + 40 * M_LAT)],
        [stay()],
        set(),
        ReconcilePlan(delete=[1]),
    ),
    "a spot is matched at most once": (
        [spot(1, 45.0 + 100 * M_LAT)],
        [stay(), stay(45.0 + 200 * M_LAT, last=LATER)],
        set(),
        ReconcilePlan(create=[new(2, 45.0 + 200 * M_LAT, last=LATER)]),
    ),
}


@pytest.mark.parametrize(("existing", "detected", "protected", "expected"), CASES.values(), ids=CASES.keys())
def test_reconcile(existing, detected, protected, expected):
    assert reconcile(existing, detected, (START, END), protected) == expected


def _orm(id: int, name: str = "Overnight #1", notes: str | None = None) -> OvernightSpot:
    return OvernightSpot(id=id, name=name, notes=notes)


@pytest.mark.parametrize(
    ("spot", "with_media", "shared", "protected"),
    [
        (_orm(1), set(), set(), False),
        (_orm(1), {1}, set(), True),
        (_orm(1), set(), {1}, True),
        (_orm(1), {2}, {2}, False),
        (_orm(1, notes="lovely lake"), set(), set(), True),
        (_orm(1, notes="  \n"), set(), set(), False),
        (_orm(1, name="Lake"), set(), set(), True),
        (_orm(1, name="Overnight #foo"), set(), set(), True),
    ],
    ids=[
        "untouched",
        "has media",
        "in share link",
        "other spot's refs",
        "has notes",
        "blank notes",
        "renamed",
        "renamed non-numeric",
    ],
)
def test_protected_spot_ids(spot, with_media, shared, protected):
    assert (spot.id in protected_spot_ids([spot], with_media, shared)) is protected
