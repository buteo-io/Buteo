"""Overnight re-scan must not destroy user content or double-match spots."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import select, update
from tracker_core.store.models import OvernightSpot, OvernightSpotMedia, Position, Trip
from tracker_core.store.tenant_db_manager import tenant_db_manager

from .conftest import Account

BASE = datetime(2025, 1, 1, 22, 0, tzinfo=UTC)
M_LAT = 1 / 111_320


def _night(s, device_id: int, start: datetime, lon: float, lat: float) -> None:
    """8 h stationary at lon/lat starting at *start* (lon 0 → local 02:00 inside)."""
    for i in range(33):
        s.add(Position(device_id=device_id, time_id=start + timedelta(minutes=i * 15), lon=lon, lat=lat))


async def _trip(authed: httpx.AsyncClient, account: Account) -> tuple[str, int]:
    r = await authed.post(
        "/trips",
        json={
            "device_id": str(account.device_pid),
            "name": "Rescan",
            "started_at": (BASE - timedelta(hours=1)).isoformat(),
            "ended_at": (BASE + timedelta(days=3)).isoformat(),
        },
    )
    assert r.status_code == 200, r.text
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        trip_db_id = (await s.execute(select(Trip.id).where(Trip.public_id == r.json()["id"]))).scalar_one()
    return r.json()["id"], trip_db_id


def _spot(account: Account, trip_id: int, name: str, lat: float, last_stay: datetime, **kw) -> OvernightSpot:
    return OvernightSpot(
        user_id=account.user_id,
        trip_id=trip_id,
        name=name,
        lon=0.0,
        lat=lat,
        nights_count=1,
        last_stay_at=last_stay,
        **kw,
    )


async def _names(account: Account, trip_db_id: int) -> list[str]:
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        return sorted((await s.scalars(select(OvernightSpot.name).where(OvernightSpot.trip_id == trip_db_id))).all())


async def test_rescan_keeps_spots_with_user_content(authed: httpx.AsyncClient, account: Account):
    tid, trip_db_id = await _trip(authed, account)
    far = 45.1  # ~11 km away from the detected night
    inside = BASE + timedelta(hours=8)
    outside = BASE - timedelta(days=5)
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        _night(s, account.device_id, BASE, 0.0, 45.0)
        with_media = _spot(account, trip_db_id, "Overnight #1", far, outside)
        with_media_inside = _spot(account, trip_db_id, "Overnight #6", far, inside)
        s.add_all(
            [
                with_media,
                with_media_inside,
                _spot(account, trip_db_id, "Overnight #2", far, inside),
                _spot(account, trip_db_id, "Overnight #3", far, outside),
                _spot(account, trip_db_id, "Overnight #4", far, inside, notes="lovely lake"),
                _spot(account, trip_db_id, "Overnight #foo", far, inside),
            ],
        )
        await s.flush()
        s.add_all(
            [
                OvernightSpotMedia(
                    overnight_spot_id=spot.id,
                    user_id=account.user_id,
                    filename_original="a.png",
                    filename_stored="a.png",
                    media_type="image",
                    mime_type="image/png",
                    size_bytes=1,
                )
                for spot in (with_media, with_media_inside)
            ],
        )
        await s.commit()

    r = await authed.post(f"/trips/{tid}/overnight-spots/detect")
    assert r.status_code == 200, r.text
    assert r.json()["created"] == 1

    # #2 and #3 are untouched auto spots → removed; the rest survive; new one named after max index
    assert await _names(account, trip_db_id) == [
        "Overnight #1",
        "Overnight #4",
        "Overnight #6",
        "Overnight #7",
        "Overnight #foo",
    ]


async def test_two_stays_do_not_share_one_spot(authed: httpx.AsyncClient, account: Account):
    tid, trip_db_id = await _trip(authed, account)
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        # two nights 200 m apart (not merged), stored spot halfway, ~100 m from each
        _night(s, account.device_id, BASE, 0.0, 45.0)
        _night(s, account.device_id, BASE + timedelta(days=1), 0.0, 45.0 + 200 * M_LAT)
        s.add(_spot(account, trip_db_id, "Overnight #1", 45.0 + 100 * M_LAT, BASE + timedelta(hours=8)))
        await s.commit()

    r = await authed.post(f"/trips/{tid}/overnight-spots/detect")
    assert r.status_code == 200, r.text
    assert r.json()["created"] == 1
    assert await _names(account, trip_db_id) == ["Overnight #1", "Overnight #2"]


async def test_stay_matches_nearest_spot(authed: httpx.AsyncClient, account: Account):
    tid, trip_db_id = await _trip(authed, account)
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        _night(s, account.device_id, BASE, 0.0, 45.0)
        # both within radius; the farther one comes first
        s.add(_spot(account, trip_db_id, "Overnight #1", 45.0 + 140 * M_LAT, BASE))
        await s.flush()
        s.add(_spot(account, trip_db_id, "Overnight #2", 45.0 + 40 * M_LAT, BASE))
        await s.commit()

    r = await authed.post(f"/trips/{tid}/overnight-spots/detect")
    assert r.status_code == 200, r.text
    assert r.json()["created"] == 0
    assert await _names(account, trip_db_id) == ["Overnight #2"]


async def test_rescan_is_stable_for_revisits(authed: httpx.AsyncClient, account: Account):
    tid, trip_db_id = await _trip(authed, account)
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        # same place on night 1 and night 3, away in between → two separate stays
        _night(s, account.device_id, BASE, 0.0, 45.0)
        s.add(Position(device_id=account.device_id, time_id=BASE + timedelta(days=1, hours=2), lon=0.0, lat=45.1))
        _night(s, account.device_id, BASE + timedelta(days=2), 0.0, 45.0)
        await s.commit()

    for expected_created in (2, 0):
        async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
            await s.execute(
                update(Trip).where(Trip.id == trip_db_id).values(overnights_last_checked_position_time=None)
            )
            await s.commit()
        r = await authed.post(f"/trips/{tid}/overnight-spots/detect")
        assert r.status_code == 200, r.text
        assert r.json()["created"] == expected_created
        assert await _names(account, trip_db_id) == ["Overnight #1", "Overnight #2"]


async def test_rescan_keeps_spot_selected_in_share_link(authed: httpx.AsyncClient, account: Account):
    tid, trip_db_id = await _trip(authed, account)
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        _night(s, account.device_id, BASE, 0.0, 45.0)
        shared = _spot(account, trip_db_id, "Overnight #1", 45.1, BASE + timedelta(hours=8))
        s.add_all([shared, _spot(account, trip_db_id, "Overnight #2", 45.1, BASE + timedelta(hours=8))])
        await s.commit()
        shared_public_id = shared.public_id

    r = await authed.post(
        "/share-links",
        json={"trip_id": tid, "name": "Shared", "overnight_spot_ids": [str(shared_public_id)]},
    )
    assert r.status_code == 201, r.text

    r = await authed.post(f"/trips/{tid}/overnight-spots/detect")
    assert r.status_code == 200, r.text
    assert await _names(account, trip_db_id) == ["Overnight #1", "Overnight #3"]


async def test_trip_stats_counts_merged_stays(authed: httpx.AsyncClient, account: Account):
    tid, _ = await _trip(authed, account)
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        # two nights at the same place, away during the day in between → one merged stay
        _night(s, account.device_id, BASE, 0.0, 45.0)
        s.add(Position(device_id=account.device_id, time_id=BASE + timedelta(hours=12), lon=0.0, lat=45.1))
        _night(s, account.device_id, BASE + timedelta(days=1), 0.0, 45.0)
        await s.commit()

    r = await authed.post(f"/trips/{tid}/overnight-spots/detect")
    assert r.status_code == 200, r.text
    assert r.json()["created"] == 1
    stats = (await authed.get(f"/trips/{tid}/stats")).json()
    assert stats["overnights"] == 1


async def test_trip_stats_follow_persisted_spots(authed: httpx.AsyncClient, account: Account):
    tid, trip_db_id = await _trip(authed, account)
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        _night(s, account.device_id, BASE, 0.0, 45.0)
        # renamed → protected: the rescan keeps it although no stay matches it (~11 km away)
        s.add(_spot(account, trip_db_id, "Lake camp", 45.1, BASE + timedelta(hours=8)))
        await s.commit()

    r = await authed.post(f"/trips/{tid}/overnight-spots/detect")
    assert r.status_code == 200, r.text
    assert r.json()["created"] == 1
    assert await _names(account, trip_db_id) == ["Lake camp", "Overnight #1"]

    stats = (await authed.get(f"/trips/{tid}/stats")).json()
    assert stats["overnights"] == 2  # raw detection alone finds 1


async def test_trip_stats_before_first_scan_match_what_it_saves(authed: httpx.AsyncClient, account: Account):
    tid, _ = await _trip(authed, account)
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        _night(s, account.device_id, BASE, 0.0, 45.0)
        _night(s, account.device_id, BASE + timedelta(days=1), 0.0, 45.0 + 200 * M_LAT)
        await s.commit()

    before = (await authed.get(f"/trips/{tid}/stats")).json()["overnights"]
    r = await authed.post(f"/trips/{tid}/overnight-spots/detect")
    assert r.status_code == 200, r.text
    after = (await authed.get(f"/trips/{tid}/stats")).json()["overnights"]
    assert before == r.json()["created"] == after == 2


async def test_ongoing_trip_rescan_and_cooldown(authed: httpx.AsyncClient, account: Account):
    r = await authed.post(
        "/trips",
        json={
            "device_id": str(account.device_pid),
            "name": "Ongoing",
            "started_at": (BASE - timedelta(hours=1)).isoformat(),
        },
    )
    assert r.status_code == 200, r.text
    tid = r.json()["id"]
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        _night(s, account.device_id, BASE, 0.0, 45.0)
        await s.commit()
    r = await authed.post(f"/trips/{tid}/overnight-spots/detect")
    assert r.json()["created"] == 1

    # No new positions: within the cooldown since the last scan.
    r = await authed.post(f"/trips/{tid}/overnight-spots/detect")
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "cooldown"

    # New night elsewhere: rescan compares stored (naive) spots against the "now" window end.
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        _night(s, account.device_id, BASE + timedelta(days=1), 0.0, 45.1)
        await s.commit()
    r = await authed.post(f"/trips/{tid}/overnight-spots/detect")
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "updated"
    assert r.json()["created"] == 1


async def test_trip_stats_recount_after_window_edit(authed: httpx.AsyncClient, account: Account):
    tid, _ = await _trip(authed, account)
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        _night(s, account.device_id, BASE, 0.0, 45.0)
        _night(s, account.device_id, BASE + timedelta(days=1), 0.0, 45.1)
        await s.commit()
    r = await authed.post(f"/trips/{tid}/overnight-spots/detect")
    assert r.json()["created"] == 2

    # Shrink the window so only the first night is inside.
    r = await authed.patch(f"/trips/{tid}", json={"ended_at": (BASE + timedelta(hours=12)).isoformat()})
    assert r.status_code == 200, r.text
    assert (await authed.get(f"/trips/{tid}/stats")).json()["overnights"] == 1
