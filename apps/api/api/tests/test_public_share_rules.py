"""Characterization tests for public share privacy rules (HTTP level).

Pins current behaviour of /share/{token}, /share/{token}/verify and
/share/{token}/media/{id} before the ShareView refactor.
"""

from __future__ import annotations

import math
from datetime import UTC, datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import select
from tracker_core.store.models import OvernightSpot, Position, Trip
from tracker_core.store.tenant_db_manager import tenant_db_manager

from . import test_public_share_media as _share_media
from .conftest import Account

account = _share_media.account  # tenant id without underscores

PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4"
    b"\x89\x00\x00\x00\nIDATx\x9cc\x00\x01\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
)
NOT_FOUND = {"detail": "Share link not found or inactive"}


def _blur(coord: float, meters: int, lat: float | None = None) -> float:
    if meters == 0:
        return coord
    per_m = 1 / (111320 * math.cos(math.radians(lat))) if lat is not None else 1 / 111320
    step = meters * per_m
    return round(coord / step) * step


async def _setup(authed: httpx.AsyncClient, account: Account) -> dict:
    """Trip with 2 positions, 2 places, 3 spots (old, recent, unselected-old), media on each."""
    start = datetime.now(UTC) - timedelta(days=10)
    r = await authed.post(
        "/trips",
        json={"device_id": str(account.device_pid), "name": "Rules", "started_at": start.isoformat(), "ended_at": None},
    )
    assert r.status_code == 200, r.text
    trip_pid = r.json()["id"]

    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        trip = (await s.execute(select(Trip).where(Trip.public_id == trip_pid))).scalar_one()
        s.add(Position(device_id=trip.device_id, time_id=start + timedelta(days=1), lon=13.40123, lat=52.52037))
        s.add(Position(device_id=trip.device_id, time_id=datetime.now(UTC) - timedelta(hours=1), lon=13.5, lat=52.6))
        spots = {
            name: OvernightSpot(
                user_id=account.user_id, trip_id=trip.id, name=name, lon=lon, lat=lat, nights_count=1, last_stay_at=at
            )
            for name, lon, lat, at in [
                ("old", 11.12345, 48.12345, datetime.now(UTC) - timedelta(hours=96)),
                ("recent", 11.5, 48.5, datetime.now(UTC) - timedelta(hours=10)),
                ("unselected", 11.9, 48.9, datetime.now(UTC) - timedelta(hours=96)),
            ]
        }
        s.add_all(spots.values())
        await s.commit()
        spot_pids = {k: v.public_id for k, v in spots.items()}

    place_pids = {}
    for name, lon, lat in [("selected", 10.12345, 47.12345), ("unselected", 10.5, 47.5)]:
        r = await authed.post(
            "/places",
            json={"name": name, "lon": lon, "lat": lat, "place_category": "POI", "trip_ids": [trip_pid]},
        )
        assert r.status_code == 200, r.text
        place_pids[name] = r.json()["id"]

    media = {}
    for kind, pids in (("places", place_pids), ("overnight-spots", spot_pids)):
        for name, pid in pids.items():
            r = await authed.post(f"/{kind}/{pid}/media", files={"file": ("x.png", PNG, "image/png")})
            assert r.status_code == 200, r.text
            media[f"{kind}:{name}"] = r.json()["id"]

    return {"trip": trip_pid, "spots": spot_pids, "places": place_pids, "media": media, "start": start}


async def _link(authed: httpx.AsyncClient, ctx: dict, **kw) -> dict:
    body = {
        "trip_id": ctx["trip"],
        "name": kw.pop("name", "link"),
        "place_ids": [ctx["places"]["selected"]],
        "overnight_spot_ids": [ctx["spots"]["old"], ctx["spots"]["recent"]],
        **kw,
    }
    r = await authed.post("/share-links", json=body)
    assert r.status_code == 201, r.text
    return r.json()


@pytest.mark.asyncio
@pytest.mark.parametrize("blur", [0, 500])
async def test_selection_delay_and_blur(authed: httpx.AsyncClient, account: Account, blur: int):
    ctx = await _setup(authed, account)
    link = await _link(authed, ctx, delay_hours=72, blur_meters=blur)
    authed.cookies.clear()

    r = await authed.get(f"/share/{link['token']}")
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["blur_meters"] == blur

    # delay cutoff: position 1h ago dropped, window end = now - 72h
    [pos] = data["positions"]
    assert (pos["lon"], pos["lat"]) == (_blur(13.40123, blur, lat=52.52037), _blur(52.52037, blur))
    ended = datetime.fromisoformat(data["ended_at"])
    assert abs((datetime.now(UTC) - timedelta(hours=72) - ended).total_seconds()) < 60

    # only selected place, blurred, with its media
    [place] = data["places"]
    assert place["id"] == ctx["places"]["selected"]
    assert (place["lon"], place["lat"]) == (_blur(10.12345, blur, lat=47.12345), _blur(47.12345, blur))
    assert [m["id"] for m in place["media"]] == [ctx["media"]["places:selected"]]

    # only selected spot before cutoff
    [spot] = data["overnight_spots"]
    assert spot["id"] == ctx["spots"]["old"]
    assert (spot["lon"], spot["lat"]) == (_blur(11.12345, blur, lat=48.12345), _blur(48.12345, blur))
    assert [m["id"] for m in spot["media"]] == [ctx["media"]["overnight-spots:old"]]

    # media serving mirrors the JSON
    tok = link["token"]
    for key, code in [
        ("places:selected", 200),
        ("places:unselected", 404),
        ("overnight-spots:old", 200),
        ("overnight-spots:recent", 404),
        ("overnight-spots:unselected", 404),
    ]:
        mr = await authed.get(f"/share/{tok}/media/{ctx['media'][key]}")
        assert mr.status_code == code, (key, mr.text)
        if code == 404:
            assert mr.json() == {"detail": "Media not found"}
        else:
            assert mr.content == PNG


@pytest.mark.asyncio
async def test_inactive_link_404_everywhere(authed: httpx.AsyncClient, account: Account):
    ctx = await _setup(authed, account)
    paused = await _link(authed, ctx, name="paused", is_active=False)
    revoked = await _link(authed, ctx, name="revoked", delay_hours=0)
    r = await authed.post(f"/share-links/{revoked['id']}/revoke")
    assert r.status_code == 204, r.text
    authed.cookies.clear()

    for link in (paused, revoked):
        tok = link["token"]
        for res in (
            await authed.get(f"/share/{tok}"),
            await authed.get(f"/share/{tok}/media/{ctx['media']['places:selected']}"),
            await authed.post(f"/share/{tok}/verify", json={"password": "x"}),
        ):
            assert res.status_code == 404, res.text
            assert res.json() == NOT_FOUND


@pytest.mark.asyncio
async def test_unknown_secret_for_known_tenant_404(client: httpx.AsyncClient, account: Account):
    tok = f"{account.tenant_id}_doesnotexist"
    for res in (
        await client.get(f"/share/{tok}"),
        await client.get(f"/share/{tok}/media/med00000000-0000-0000-0000-000000000000"),
        await client.post(f"/share/{tok}/verify", json={"password": "x"}),
    ):
        assert res.status_code == 404, res.text
        assert res.json() == NOT_FOUND


@pytest.mark.asyncio
async def test_past_share_end_still_served_with_clamped_window(authed: httpx.AsyncClient, account: Account):
    """No link-level expiry exists: a share window that ended is served, clamped."""
    ctx = await _setup(authed, account)
    share_end = ctx["start"] + timedelta(days=2)
    link = await _link(
        authed, ctx, delay_hours=0, share_started_at=ctx["start"].isoformat(), share_ended_at=share_end.isoformat()
    )
    authed.cookies.clear()

    r = await authed.get(f"/share/{link['token']}")
    assert r.status_code == 200, r.text
    data = r.json()
    assert datetime.fromisoformat(data["ended_at"]) == share_end
    assert len(data["positions"]) == 1
    # spots are filtered against the clamped end: "old" (96h ago) is after share_end
    assert data["overnight_spots"] == []
    mr = await authed.get(f"/share/{link['token']}/media/{ctx['media']['overnight-spots:old']}")
    assert mr.status_code == 404


@pytest.mark.asyncio
async def test_share_window_with_offset_is_stored_as_utc(authed: httpx.AsyncClient, account: Account):
    ctx = await _setup(authed, account)
    share_end = ctx["start"] + timedelta(days=2)
    plus_2 = timezone(timedelta(hours=2))
    link = await _link(authed, ctx, delay_hours=0, share_ended_at=share_end.astimezone(plus_2).isoformat())
    assert datetime.fromisoformat(link["share_ended_at"]) == share_end
    patched = await authed.patch(
        f"/share-links/{link['id']}", json={"share_started_at": ctx["start"].astimezone(plus_2).isoformat()}
    )
    assert datetime.fromisoformat(patched.json()["share_started_at"]) == ctx["start"]
    authed.cookies.clear()

    r = await authed.get(f"/share/{link['token']}")
    assert r.status_code == 200, r.text
    assert datetime.fromisoformat(r.json()["ended_at"]) == share_end


@pytest.mark.asyncio
async def test_verify_without_password_is_ok(authed: httpx.AsyncClient, account: Account):
    ctx = await _setup(authed, account)
    link = await _link(authed, ctx)
    authed.cookies.clear()
    r = await authed.post(f"/share/{link['token']}/verify", json={"password": "anything"})
    assert r.status_code == 200
    assert r.json() == {"ok": True}


@pytest.mark.asyncio
async def test_malformed_token_404_logged_in_or_not(authed: httpx.AsyncClient):
    """A token without the tenant delimiter is an unknown link, whoever asks."""
    for _ in range(2):
        for res in (
            await authed.get("/share/nounderscore"),
            await authed.get("/share/nounderscore/media/med00000000-0000-0000-0000-000000000000"),
            await authed.post("/share/nounderscore/verify", json={"password": "x"}),
        ):
            assert res.status_code == 404, res.text
            assert res.json() == NOT_FOUND
        authed.cookies.clear()
