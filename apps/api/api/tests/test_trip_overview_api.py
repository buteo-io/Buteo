"""Trip overview: ``summary`` on GET /trips, GET /overnight-spots, GET /tracks."""

from __future__ import annotations

import functools
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from api.routers import trips as trips_router
from sqlalchemy import select, update
from tracker_core import queries, trip_summary_service
from tracker_core.store.ingest import PositionData, store_positions
from tracker_core.store.models import Device, OvernightSpot, Position, Trip, TripSummary
from tracker_core.store.tenant_db_manager import tenant_db_manager

from .conftest import Account

START = datetime(2025, 6, 1, 8, tzinfo=UTC)
PNG = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"


def _at(minute: float) -> datetime:
    return START + timedelta(minutes=minute)


async def _seed(account: Account, n: int = 11, device_id: int | None = None, lat: float = 52.0) -> None:
    """``n`` fixes one minute apart heading east at 60 km/h, from START."""
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        for i in range(n):
            s.add(
                Position(
                    device_id=device_id or account.device_id,
                    time_id=_at(i),
                    lon=13.0 + i * 0.001,
                    lat=lat,
                    speed=60.0,
                ),
            )
        await s.commit()


async def _trip(c: httpx.AsyncClient, device_pid: str, start: datetime, end: datetime | None) -> str:
    body = {"device_id": device_pid, "name": "T", "started_at": start.isoformat(), "ended_at": end and end.isoformat()}
    r = await c.post("/trips", json=body)
    assert r.status_code == 200, r.text
    return r.json()["id"]


async def _summary(c: httpx.AsyncClient, tid: str) -> dict:
    r = await c.get("/trips")
    assert r.status_code == 200, r.text
    return next(t for t in r.json() if t["id"] == tid)["summary"]


async def _matches_stats(c: httpx.AsyncClient, tid: str) -> dict:
    """Summary of ``tid``; asserts distance and moving time equal GET /trips/{id}/stats exactly."""
    summary = await _summary(c, tid)
    stats = (await c.get(f"/trips/{tid}/stats")).json()
    assert (summary["distance_km"], summary["moving_s"]) == (stats["distance_km"], stats["moving_s"])
    return summary


async def _ingest(account: Account, *fixes: PositionData) -> None:
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        await store_positions(s, account.device_id, list(fixes))


# --- summary on GET /trips ------------------------------------------------


async def test_summary_matches_stats_for_ended_and_ongoing(authed: httpx.AsyncClient, account: Account):
    await _seed(account, n=21)
    ended = await _trip(authed, account.device_pid, _at(0), _at(10))
    ongoing = await _trip(authed, account.device_pid, _at(10.5), None)

    s_ended = await _matches_stats(authed, ended)
    s_ongoing = await _matches_stats(authed, ongoing)
    assert s_ended["distance_km"] > 0 and s_ended["moving_s"] == 600
    assert s_ongoing["distance_km"] > 0
    assert s_ended == {**s_ended, "photos": 0, "overnight_spots": None, "nights": None}


async def test_summary_is_stored_and_reused(authed: httpx.AsyncClient, account: Account):
    await _seed(account)
    tid = await _trip(authed, account.device_pid, _at(0), _at(10))
    await _summary(authed, tid)
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        first = (await s.scalars(select(TripSummary))).one().computed_at
    await _summary(authed, tid)
    await authed.get("/tracks")
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        assert (await s.scalars(select(TripSummary))).one().computed_at == first


async def test_summary_counts_photos_spots_and_nights(
    authed: httpx.AsyncClient,
    account: Account,
    tmp_path,
    monkeypatch,
):
    from tracker_core.internal.appctx.config import AppConfig

    monkeypatch.setattr(AppConfig, "data_dir", str(tmp_path))
    await _seed(account)
    tid = await _trip(authed, account.device_pid, _at(0), _at(5))
    other = await _trip(authed, account.device_pid, _at(6), _at(10))

    # A Place on both trips: its photo counts in each.
    place = (
        await authed.post(
            "/places",
            json={"name": "Lake", "lon": 13.0, "lat": 52.0, "place_category": "POI", "trip_ids": [tid, other]},
        )
    ).json()
    r = await authed.post(f"/places/{place['id']}/media", files={"file": ("a.png", PNG, "image/png")})
    assert r.status_code == 200, r.text

    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        trip_id = await s.scalar(select(Trip.id).where(Trip.public_id == tid))
        spots = [
            OvernightSpot(
                user_id=account.user_id,
                trip_id=trip_id,
                name=f"S{n}",
                lon=13.0,
                lat=52.0,
                nights_count=n,
                last_stay_at=_at(n),
            )
            for n in (1, 2)
        ]
        s.add_all(spots)
        await s.commit()
        spot_pid = spots[0].public_id
    r = await authed.post(f"/overnight-spots/{spot_pid}/media", files={"file": ("b.png", PNG, "image/png")})
    assert r.status_code == 200, r.text

    s = await _summary(authed, tid)
    assert (s["photos"], s["overnight_spots"], s["nights"]) == (2, None, None)  # detection never ran
    assert (await _summary(authed, other))["photos"] == 1

    async with tenant_db_manager.get_tenant_session(account.tenant_id) as db:
        await db.execute(update(Trip).values(overnights_detected_at=_at(20)))
        await db.commit()
    s = await _summary(authed, tid)
    assert (s["photos"], s["overnight_spots"], s["nights"]) == (2, 2, 3)
    s = await _summary(authed, other)
    assert (s["overnight_spots"], s["nights"]) == (0, 0)


# --- freshness --------------------------------------------------------------


async def test_summary_follows_window_edit_and_reopen(authed: httpx.AsyncClient, account: Account):
    await _seed(account, n=21)
    tid = await _trip(authed, account.device_pid, _at(0), _at(10))
    full = await _matches_stats(authed, tid)

    assert (await authed.patch(f"/trips/{tid}", json={"ended_at": _at(5).isoformat()})).status_code == 200
    shorter = await _matches_stats(authed, tid)
    assert shorter["distance_km"] < full["distance_km"]

    assert (await authed.patch(f"/trips/{tid}", json={"started_at": _at(2).isoformat()})).status_code == 200
    assert (await _matches_stats(authed, tid))["distance_km"] < shorter["distance_km"]

    assert (await authed.patch(f"/trips/{tid}", json={"ended_at": None})).status_code == 200
    assert (await _matches_stats(authed, tid))["distance_km"] > full["distance_km"]


async def _second_device(account: Account) -> tuple[int, str]:
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        entity_id = await s.scalar(select(Device.entity_id).where(Device.id == account.device_id))
        d2 = Device(entity_id=entity_id, imei="999999999999991", name="Second")
        s.add(d2)
        await s.commit()
        return d2.id, d2.public_id


async def test_summary_follows_device_change(authed: httpx.AsyncClient, account: Account):
    d2_id, d2_pid = await _second_device(account)
    await _seed(account, n=3)
    await _seed(account, n=11, device_id=d2_id)
    tid = await _trip(authed, account.device_pid, _at(0), _at(10))
    before = await _matches_stats(authed, tid)

    assert (await authed.patch(f"/trips/{tid}", json={"device_id": d2_pid})).status_code == 200
    assert (await _matches_stats(authed, tid))["distance_km"] > before["distance_km"]


async def test_device_change_forces_overnight_rescan(authed: httpx.AsyncClient, account: Account):
    _, d2_pid = await _second_device(account)
    tid = await _trip(authed, account.device_pid, _at(0), _at(10))
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        await s.execute(
            update(Trip)
            .where(Trip.public_id == tid)
            .values(overnights_detected_at=_at(20), overnights_last_checked_position_time=_at(10)),
        )
        await s.commit()

    assert (await authed.patch(f"/trips/{tid}", json={"device_id": d2_pid})).status_code == 200
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        t = await s.scalar(select(Trip).where(Trip.public_id == tid))
        assert (t.overnights_detected_at, t.overnights_last_checked_position_time) == (None, None)


async def test_ongoing_summary_follows_new_fix(authed: httpx.AsyncClient, account: Account):
    await _seed(account)
    tid = await _trip(authed, account.device_pid, _at(0), None)
    before = await _matches_stats(authed, tid)

    await _ingest(account, PositionData(time_id=_at(11), lat=52.0, lon=13.02, speed=60.0))
    assert (await _matches_stats(authed, tid))["distance_km"] > before["distance_km"]
    assert (await authed.get("/tracks")).json()[0]["points"][-1] == [13.02, 52.0]


async def test_summary_follows_position_delete(authed: httpx.AsyncClient, account: Account):
    await _seed(account)
    tid = await _trip(authed, account.device_pid, _at(0), _at(10))
    before = await _matches_stats(authed, tid)

    last = (await authed.get(f"/trips/{tid}/positions")).json()[-1]["id"]
    assert (await authed.delete(f"/devices/{account.device_pid}/positions/{last}")).status_code == 204
    assert (await _matches_stats(authed, tid))["distance_km"] < before["distance_km"]


async def test_summary_follows_late_position(authed: httpx.AsyncClient, account: Account):
    await _seed(account, n=21)
    tid = await _trip(authed, account.device_pid, _at(0), _at(10))
    before = await _matches_stats(authed, tid)
    track_before = (await authed.get("/tracks")).json()[0]["points"]

    # A buffered fix from inside the ended window arrives after the newer ones.
    await _ingest(account, PositionData(time_id=_at(5.5), lat=52.01, lon=13.0055, speed=60.0))
    assert (await _matches_stats(authed, tid))["distance_km"] > before["distance_km"]
    assert [13.0055, 52.01] not in track_before
    assert [13.0055, 52.01] in (await authed.get("/tracks")).json()[0]["points"]


async def test_summary_follows_spike_filter(authed: httpx.AsyncClient, account: Account):
    await _seed(account)  # minutes 0..10, A = minute 10
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        s.add(Position(device_id=account.device_id, time_id=_at(11), lon=13.011, lat=52.2, speed=60.0))  # B: ~22 km off
        await s.commit()
    tid = await _trip(authed, account.device_pid, _at(0), _at(12))
    with_spike = await _matches_stats(authed, tid)
    assert with_spike["distance_km"] > 20  # the A -> B leg

    # C arrives after the trip ended, next to A: ingest flags B as a spike.
    await _ingest(account, PositionData(time_id=_at(13), lat=52.0, lon=13.012, speed=60.0))
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        assert await s.scalar(select(Position.is_filtered).where(Position.time_id == _at(11)))
    assert (await _matches_stats(authed, tid))["distance_km"] < 1


async def test_summary_above_analytics_cap(authed: httpx.AsyncClient, account: Account, monkeypatch):
    await _seed(account, n=25)
    tid = await _trip(authed, account.device_pid, _at(0), _at(30))
    expected = (await authed.get(f"/trips/{tid}/stats")).json()

    # Stats and the summary both read the window in chunks, so neither refuses it.
    chunked = functools.partial(queries.iter_positions, chunk=4)
    monkeypatch.setattr(queries, "MAX_ANALYTICS_POINTS", 10)
    monkeypatch.setattr(trips_router, "MAX_ANALYTICS_POINTS", 10)
    monkeypatch.setattr(trips_router, "iter_positions", chunked)
    monkeypatch.setattr(trip_summary_service, "iter_positions", chunked)
    r = await authed.get(f"/trips/{tid}/stats")
    assert r.status_code == 200, r.text
    assert r.json() == expected
    s = await _summary(authed, tid)
    assert (s["distance_km"], s["moving_s"]) == (expected["distance_km"], expected["moving_s"])


async def test_iter_positions_pages_through_ties(account: Account):
    await _seed(account)
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        s.add_all(Position(device_id=account.device_id, time_id=_at(5), lon=13.1 + i, lat=52.0) for i in range(3))
        s.add(Position(device_id=account.device_id, time_id=_at(6), lon=14.0, lat=52.0, is_filtered=True))
        await s.commit()
        expected = [p.id for p in await queries.positions_in_window(s, account.device_id, _at(0), _at(10))]
        got = [r.id async for r in queries.iter_positions(s, account.device_id, _at(0), _at(10), chunk=3)]
    assert got == expected and len(got) == 14


# --- GET /overnight-spots -------------------------------------------------


async def _add_spot(account: Account, tid: str, name: str, last_stay: datetime) -> str:
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        trip_id = await s.scalar(select(Trip.id).where(Trip.public_id == tid))
        spot = OvernightSpot(
            user_id=account.user_id, trip_id=trip_id, name=name, lon=13.0, lat=52.0, last_stay_at=last_stay
        )
        s.add(spot)
        await s.commit()
        return spot.public_id


async def test_all_overnight_spots(
    authed: httpx.AsyncClient,
    other_authed: httpx.AsyncClient,
    account: Account,
    other_account: Account,
    tmp_path,
    monkeypatch,
):
    from tracker_core.internal.appctx.config import AppConfig

    monkeypatch.setattr(AppConfig, "data_dir", str(tmp_path))
    t1 = await _trip(authed, account.device_pid, _at(0), _at(60))
    t2 = await _trip(authed, account.device_pid, _at(120), _at(180))
    older = await _add_spot(account, t1, "older", _at(30))
    newer = await _add_spot(account, t2, "newer", _at(150))
    theirs = await _trip(other_authed, other_account.device_pid, _at(0), _at(60))
    await _add_spot(other_account, theirs, "theirs", _at(30))
    r = await authed.post(f"/overnight-spots/{older}/media", files={"file": ("a.png", PNG, "image/png")})
    assert r.status_code == 200, r.text

    r = await authed.get("/overnight-spots")
    assert r.status_code == 200, r.text
    spots = r.json()
    assert [(s["id"], s["trip_id"]) for s in spots] == [(newer, t2), (older, t1)]
    assert [len(s["media"]) for s in spots] == [0, 1]
    assert [s["name"] for s in (await other_authed.get("/overnight-spots")).json()] == ["theirs"]


# --- GET /tracks ------------------------------------------------------------


async def test_tracks(
    authed: httpx.AsyncClient,
    other_authed: httpx.AsyncClient,
    account: Account,
    monkeypatch,
):
    # Zig-zag north-east with ~100 m legs: nothing to thin or simplify.
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        for i in range(30):
            s.add(
                Position(
                    device_id=account.device_id,
                    time_id=_at(i),
                    lon=13.0 + i * 0.002,
                    lat=52.0 + (0.001 if i % 2 else 0.0) + i * 0.0001,
                ),
            )
        await s.commit()
    tid = await _trip(authed, account.device_pid, _at(0), _at(29))

    r = await authed.get("/tracks")
    assert r.status_code == 200, r.text
    [track] = r.json()
    assert track["trip_id"] == tid
    pts = track["points"]
    assert len(pts) == 30
    assert pts[0] == [13.0, 52.0]  # [lon, lat]
    assert pts == sorted(pts)  # time order: lon grows with time
    assert all(round(c, 5) == c for p in pts for c in p)
    assert (await other_authed.get("/tracks")).json() == []

    monkeypatch.setattr(trip_summary_service, "TRACK_MAX_POINTS", 8)
    monkeypatch.setattr(trip_summary_service, "VERSION", trip_summary_service.VERSION + 1)  # stored rows refresh
    [track] = (await authed.get("/tracks")).json()
    assert 2 <= len(track["points"]) <= 8
    assert track["points"][0] == [13.0, 52.0]


@pytest.mark.parametrize("path", ["/tracks", "/overnight-spots"])
async def test_overview_requires_login(client: httpx.AsyncClient, path: str):
    assert (await client.get(path)).status_code == 401
