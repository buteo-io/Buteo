"""The pure Share link rules in api.share_view: no database, no HTTP."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import pytest
from api.share_view import ShareView, photo_day
from tracker_core.store.models import Place, PlaceMedia, ShareLink, Trip

NOW = datetime(2026, 6, 10, 12, 0, tzinfo=UTC)


def _link(
    *, trip_ended_at: datetime | None = None, delay_hours: int = 72, blur_meters: int = 0, places=()
) -> ShareLink:
    trip = Trip(name="T", started_at=NOW - timedelta(days=10), ended_at=trip_ended_at, places=list(places))
    return ShareLink(
        trip=trip,
        delay_hours=delay_hours,
        blur_meters=blur_meters,
        share_started_at=None,
        share_ended_at=None,
        include_all=False,
        selected_places=list(places),
        selected_overnight_spots=[],
    )


def _media(at: datetime) -> PlaceMedia:
    return PlaceMedia(taken_at=at, created_at=NOW)


def test_delay_window_ends_at_cutoff_and_hides_later_media():
    view = ShareView.at(_link(delay_hours=72), NOW)
    cutoff = NOW - timedelta(hours=72)
    assert (view.start, view.end, view.ongoing) == (NOW - timedelta(days=10), cutoff, True)
    assert view.media_visible(_media(cutoff))
    assert not view.media_visible(_media(cutoff + timedelta(seconds=1)))


@pytest.mark.parametrize(
    ("ended_ago", "end", "ongoing"),
    [
        (None, NOW - timedelta(hours=72), True),  # ongoing Trip: the cutoff trails now
        (timedelta(hours=10), NOW - timedelta(hours=72), True),  # ended within the delay: last hours still come
        (timedelta(hours=100), NOW - timedelta(hours=100), False),  # ended before the cutoff: complete
    ],
    ids=["ongoing", "ended_within_delay", "ended"],
)
def test_ongoing_trip(ended_ago, end, ongoing):
    view = ShareView.at(_link(trip_ended_at=NOW - ended_ago if ended_ago else None), NOW)
    assert (view.end, view.ongoing) == (end, ongoing)


def test_no_delay_ongoing_trip_ends_now():
    assert ShareView.at(_link(delay_hours=0), NOW).end == NOW


@pytest.mark.parametrize(
    ("taken_at", "day"),
    [
        (datetime(2026, 1, 3, 3, 59, tzinfo=UTC), date(2026, 1, 2)),  # before 04:00: still the evening's day
        (datetime(2026, 1, 3, 4, 0, tzinfo=UTC), date(2026, 1, 3)),
    ],
)
def test_photo_day_starts_at_04(taken_at: datetime, day: date):
    assert photo_day(_media(taken_at), lon=0.0) == day


def test_photo_day_falls_back_to_upload_time():
    assert photo_day(PlaceMedia(taken_at=None, created_at=datetime(2026, 1, 3, 3, 0, tzinfo=UTC)), 0.0) == date(
        2026, 1, 2
    )


def test_blur_snaps_to_grid_only_when_on():
    lon, lat = 13.40123, 52.52037
    assert ShareView.at(_link(blur_meters=0), NOW).blur(lon, lat) == (lon, lat)
    blurred = ShareView.at(_link(blur_meters=500), NOW).blur(lon, lat)
    lat_step = 500 / 111320
    assert blurred[1] == round(lat / lat_step) * lat_step
    assert blurred != (lon, lat)
    assert abs(blurred[0] - lon) < 0.01 and abs(blurred[1] - lat) < 0.01


def test_visible_places_need_a_visible_medium_or_their_own_age():
    cutoff = NOW - timedelta(hours=72)
    old, fresh, with_late_media, with_media = (
        Place(id=i, name=n, created_at=at)
        for i, n, at in [(1, "old", cutoff), (2, "fresh", NOW), (3, "late", cutoff), (4, "shown", NOW)]
    )
    shown, late = _media(cutoff), _media(NOW)
    view = ShareView.at(_link(places=[old, fresh, with_late_media, with_media]), NOW)
    got = view.visible_places({3: [late], 4: [shown, late]})
    assert [(p.name, m) for p, m in got] == [("old", []), ("shown", [shown])]
