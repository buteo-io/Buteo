"""Characterization tests for public share privacy rules (HTTP level).

Pins current behaviour of /share/{token}, /share/{token}/verify and
/share/{token}/media/{id} before the ShareView refactor.
"""

from __future__ import annotations

import io
import json
import math
from datetime import UTC, datetime, timedelta, timezone

import httpx
import pytest
from PIL import Image
from sqlalchemy import select
from tracker_core.store.models import OvernightSpot, OvernightSpotMedia, Place, PlaceMedia, Position, Trip
from tracker_core.store.tenant_db_manager import tenant_db_manager

from . import test_public_share_media as _share_media
from .conftest import Account

account = _share_media.account  # tenant id without underscores


def _png(n: int) -> bytes:
    """A distinct valid image per upload: the same image twice in one media table is a duplicate."""
    buf = io.BytesIO()
    Image.new("RGB", (1, 1), (n, 0, 0)).save(buf, format="PNG")
    return buf.getvalue()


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
            r = await authed.post(f"/{kind}/{pid}/media", files={"file": ("x.png", _png(len(media)), "image/png")})
            assert r.status_code == 200, r.text
            media[f"{kind}:{name}"] = r.json()["id"]

    # Places and media predate any delay cutoff, so only selection / spot rules decide.
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        for model in (Place, PlaceMedia, OvernightSpotMedia):
            for row in (await s.scalars(select(model).where(model.user_id == account.user_id))).all():
                row.created_at = start + timedelta(days=1)
        await s.commit()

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
            assert mr.headers["content-type"] == "image/jpeg"  # stored cleaned (ADR 0001)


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


async def _set(account: Account, model, public_id: str, **cols) -> None:
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        row = (await s.execute(select(model).where(model.public_id == public_id))).scalar_one()
        for k, v in cols.items():
            setattr(row, k, v)
        await s.commit()


async def _media_ids(authed: httpx.AsyncClient, token: str) -> tuple[dict, dict]:
    data = (await authed.get(f"/share/{token}")).json()
    return (
        {p["id"]: [m["id"] for m in p["media"]] for p in data["places"]},
        {s["id"]: [m["id"] for m in s["media"]] for s in data["overnight_spots"]},
    )


@pytest.mark.asyncio
async def test_media_hidden_until_capture_time_inside_window(authed: httpx.AsyncClient, account: Account):
    ctx = await _setup(authed, account)
    place = ctx["places"]["selected"]
    now = datetime.now(UTC)
    old = ctx["media"]["places:selected"]  # taken_at null, created_at backdated -> visible
    ids = {}
    for name in ("recent_capture", "null_capture_recent_upload", "old_capture_recent_upload"):
        r = await authed.post(f"/places/{place}/media", files={"file": ("x.png", _png(100 + len(ids)), "image/png")})
        assert r.status_code == 200, r.text
        ids[name] = r.json()["id"]
    long_ago = now - timedelta(days=9)
    await _set(account, PlaceMedia, ids["recent_capture"], taken_at=now - timedelta(hours=1), created_at=long_ago)
    await _set(account, PlaceMedia, ids["old_capture_recent_upload"], taken_at=now - timedelta(hours=96))
    link = await _link(authed, ctx, delay_hours=72)

    places, _ = await _media_ids(authed, link["token"])
    assert sorted(places[place]) == sorted([old, ids["old_capture_recent_upload"]])
    for key in ("recent_capture", "null_capture_recent_upload"):
        mr = await authed.get(f"/share/{link['token']}/media/{ids[key]}")
        assert mr.status_code == 404, key
        assert mr.json() == {"detail": "Media not found"}

    # window end passes the capture time -> visible
    r = await authed.patch(f"/share-links/{link['id']}", json={"delay_hours": 0})
    assert r.status_code == 200, r.text
    places, _ = await _media_ids(authed, link["token"])
    assert set(places[place]) == {old, *ids.values()}
    assert (await authed.get(f"/share/{link['token']}/media/{ids['recent_capture']}")).status_code == 200


@pytest.mark.asyncio
async def test_place_listed_only_with_visible_media_or_by_created_at(authed: httpx.AsyncClient, account: Account):
    ctx = await _setup(authed, account)
    now = datetime.now(UTC)
    pids = {}
    for name in ("hidden_media", "empty_new", "empty_old"):
        r = await authed.post(
            "/places",
            json={"name": name, "lon": 10.0, "lat": 47.0, "place_category": "POI", "trip_ids": [ctx["trip"]]},
        )
        assert r.status_code == 200, r.text
        pids[name] = r.json()["id"]
    r = await authed.post(f"/places/{pids['hidden_media']}/media", files={"file": ("x.png", _png(200), "image/png")})
    assert r.status_code == 200, r.text
    await _set(account, PlaceMedia, r.json()["id"], taken_at=now - timedelta(hours=1))
    await _set(account, Place, pids["hidden_media"], created_at=now - timedelta(days=9))  # Place age is irrelevant
    await _set(account, Place, pids["empty_old"], created_at=now - timedelta(hours=96))
    link = await _link(authed, ctx, delay_hours=72, place_ids=[ctx["places"]["selected"], *pids.values()])

    places, _ = await _media_ids(authed, link["token"])
    assert set(places) == {ctx["places"]["selected"], pids["empty_old"]}


@pytest.mark.asyncio
async def test_overnight_spot_media_follow_media_rule(authed: httpx.AsyncClient, account: Account):
    ctx = await _setup(authed, account)
    hidden = ctx["media"]["overnight-spots:old"]
    await _set(account, OvernightSpotMedia, hidden, taken_at=datetime.now(UTC) - timedelta(hours=1))
    link = await _link(authed, ctx, delay_hours=72)

    _, spots = await _media_ids(authed, link["token"])
    assert spots == {ctx["spots"]["old"]: []}  # spot rule still lists the spot
    assert (await authed.get(f"/share/{link['token']}/media/{hidden}")).status_code == 404


@pytest.mark.asyncio
async def test_include_all_shares_places_added_later_under_the_same_rules(authed: httpx.AsyncClient, account: Account):
    ctx = await _setup(authed, account)
    everything = await _link(authed, ctx, name="all", delay_hours=72, include_all=True)
    selected = await _link(authed, ctx, name="selected", delay_hours=72)
    assert (everything["include_all"], selected["include_all"]) == (True, False)

    # Added after both links: one old enough, one whose medium's Capture time is inside the delay.
    now = datetime.now(UTC)
    new = {}
    for name in ("old", "recent"):
        r = await authed.post(
            "/places",
            json={"name": name, "lon": 10.0, "lat": 47.0, "place_category": "POI", "trip_ids": [ctx["trip"]]},
        )
        pid = r.json()["id"]
        r = await authed.post(f"/places/{pid}/media", files={"file": ("x.png", _png(150 + len(new)), "image/png")})
        new[name] = (pid, r.json()["id"])
    await _set(account, PlaceMedia, new["old"][1], taken_at=now - timedelta(hours=96))
    await _set(account, PlaceMedia, new["recent"][1], taken_at=now - timedelta(hours=1))
    # Not on the Trip: never shared.
    r = await authed.post("/places", json={"name": "elsewhere", "lon": 9.0, "lat": 46.0, "place_category": "POI"})
    await _set(account, Place, r.json()["id"], created_at=now - timedelta(days=9))

    places, spots = await _media_ids(authed, everything["token"])
    assert places == {
        ctx["places"]["selected"]: [ctx["media"]["places:selected"]],
        ctx["places"]["unselected"]: [ctx["media"]["places:unselected"]],
        new["old"][0]: [new["old"][1]],
    }
    # Every spot on the Trip, still only after its last stay.
    assert set(spots) == {ctx["spots"]["old"], ctx["spots"]["unselected"]}
    tok = everything["token"]
    assert (await authed.get(f"/share/{tok}/media/{new['old'][1]}")).status_code == 200
    assert (await authed.get(f"/share/{tok}/media/{new['recent'][1]}")).status_code == 404
    assert (await authed.get(f"/share/{tok}/media/{ctx['media']['overnight-spots:unselected']}")).status_code == 200
    assert (await authed.get(f"/share/{tok}/media/{ctx['media']['overnight-spots:recent']}")).status_code == 404

    places, _ = await _media_ids(authed, selected["token"])
    assert set(places) == {ctx["places"]["selected"]}
    assert (await authed.get(f"/share/{selected['token']}/media/{new['old'][1]}")).status_code == 404

    # Off again: the kept selection applies.
    r = await authed.patch(f"/share-links/{everything['id']}", json={"include_all": False})
    assert r.json()["include_all"] is False
    places, _ = await _media_ids(authed, tok)
    assert set(places) == {ctx["places"]["selected"]}
    assert (await authed.get(f"/share/{tok}/media/{new['old'][1]}")).status_code == 404


@pytest.mark.asyncio
async def test_capture_time_is_owner_only(authed: httpx.AsyncClient, account: Account):
    ctx = await _setup(authed, account)
    # 23:30 UTC at lon 10.12 (+40 min solar) is already the next local day.
    await _set(
        account,
        PlaceMedia,
        ctx["media"]["places:selected"],
        taken_at=datetime(2026, 1, 1, 23, 30, tzinfo=UTC),
        lat=12.3456,
        lon=65.4321,
    )
    [owner_media] = (await authed.get(f"/places/{ctx['places']['selected']}/media")).json()
    assert owner_media["taken_at"] == "2026-01-01T23:30:00Z"

    link = await _link(authed, ctx, delay_hours=72)
    r = await authed.get(f"/share/{link['token']}")
    [media] = r.json()["places"][0]["media"]
    assert media == {"id": media["id"], "media_type": "image", "mime_type": "image/jpeg", "taken_on": "2026-01-02"}
    media_text = json.dumps([r.json()["places"], r.json()["overnight_spots"]])  # positions carry their own times
    for leak in ("2026-01-01", "23:30", "12.3456", "65.4321", "taken_at", "created_at"):
        assert leak not in media_text, leak


def _without_window_end(data: dict) -> dict:
    """Both responses are built a few ms apart, so the window end moves; everything else must match."""
    return {k: v for k, v in data.items() if k not in ("ended_at", "visible_until")}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("link_kw", "places", "spots"),
    [
        ({"blur_meters": 500}, ["selected"], ["old"]),
        ({"blur_meters": 0, "include_all": True}, ["selected", "unselected"], ["old", "unselected"]),
    ],
    ids=["selection_blurred", "include_all"],
)
async def test_preview_equals_public(authed: httpx.AsyncClient, account: Account, link_kw, places, spots):
    ctx = await _setup(authed, account)
    r = await authed.post(
        f"/places/{ctx['places']['selected']}/media", files={"file": ("y.png", _png(99), "image/png")}
    )
    assert r.status_code == 200, r.text
    delayed = r.json()["id"]  # uploaded now: inside the 72 h delay, so hidden in a visible Place
    link = await _link(authed, ctx, delay_hours=72, **link_kw)

    preview = await authed.get(f"/share-links/{link['id']}/preview")
    assert preview.status_code == 200, preview.text
    public = await authed.get(f"/share/{link['token']}")
    assert public.status_code == 200, public.text
    p, q = preview.json(), public.json()

    assert _without_window_end(p) == _without_window_end(q)
    for data in (p, q):
        assert data["delay_hours"] == 72
        assert data["visible_until"] == data["ended_at"]
        end = datetime.fromisoformat(data["visible_until"])
        assert abs((datetime.now(UTC) - timedelta(hours=72) - end).total_seconds()) < 60
    # nothing outside the selection or the delay window (spot "recent", position 1h ago) leaks
    assert sorted(x["id"] for x in p["places"]) == sorted(ctx["places"][n] for n in places)
    assert sorted(x["id"] for x in p["overnight_spots"]) == sorted(ctx["spots"][n] for n in spots)
    assert len(p["positions"]) == 1
    assert delayed not in preview.text


@pytest.mark.asyncio
async def test_preview_ignores_password_and_active_state(authed: httpx.AsyncClient, account: Account):
    ctx = await _setup(authed, account)
    link = await _link(authed, ctx, delay_hours=72, password="pw", is_active=False)

    assert (await authed.get(f"/share/{link['token']}")).status_code == 404
    preview = await authed.get(f"/share-links/{link['id']}/preview")
    assert preview.status_code == 200, preview.text
    assert [x["id"] for x in preview.json()["places"]] == [ctx["places"]["selected"]]


@pytest.mark.asyncio
async def test_preview_media_ids_serve_on_owner_endpoints(authed: httpx.AsyncClient, account: Account):
    ctx = await _setup(authed, account)
    link = await _link(authed, ctx, delay_hours=72)
    data = (await authed.get(f"/share-links/{link['id']}/preview")).json()
    [media_id] = [m["id"] for m in data["places"][0]["media"]]
    assert media_id == ctx["media"]["places:selected"]
    for url in (f"/media/{media_id}/serve", f"/media/{media_id}/thumb"):
        r = await authed.get(url)
        assert r.status_code == 200, (url, r.text)
