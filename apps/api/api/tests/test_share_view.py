"""Share page loading (api.routers.public_share) against a real tenant DB, without HTTP."""

from __future__ import annotations

import math
from datetime import UTC, date, datetime, timedelta

import pytest
from api import share_unlock, share_view
from api.deps import get_share_db
from api.routers import public_share
from fastapi import HTTPException, Request, Response
from sqlalchemy import select
from tracker_core.store.identity_db import IdentitySessionLocal
from tracker_core.store.models import (
    OvernightSpot,
    OvernightSpotMedia,
    Place,
    PlaceMedia,
    Position,
    ShareLink,
    Trip,
    User,
)
from tracker_core.store.security import (
    ShareLinkNotFound,
    hash_password,
    hash_share_token,
    issue_token,
    share_token_tenant,
)
from tracker_core.store.tenant_db_manager import tenant_db_manager
from tracker_core.timeutil import as_utc, solar_date

from . import helpers
from .conftest import Account
from .helpers import _provision_no_underscores, _purge_custom

account = helpers.account  # pytest fixture; tenant id without underscores, so share tokens resolve

TOKEN = "tnttest_secret"


def _request(cookies: dict[str, str] | None = None) -> Request:
    header = "; ".join(f"{k}={v}" for k, v in (cookies or {}).items())
    return Request({"type": "http", "headers": [(b"cookie", header.encode())] if header else []})


def _media(model, owner_field: str, owner_id: int, user_id: int):
    return model(
        **{owner_field: owner_id},
        user_id=user_id,
        filename_original="x.png",
        filename_stored="x.png",
        media_type="image",
        mime_type="image/png",
        size_bytes=1,
        created_at=datetime.now(UTC) - timedelta(days=5),  # before the delay cutoff
    )


async def _seed(s, account: Account, **link_kw) -> dict:
    now = datetime.now(UTC)
    trip = Trip(device_id=account.device_id, name="T", started_at=now - timedelta(days=10))
    s.add(trip)
    await s.flush()
    s.add_all(
        [
            Position(device_id=account.device_id, time_id=now - timedelta(days=5), lon=13.40123, lat=52.52037),
            Position(device_id=account.device_id, time_id=now - timedelta(hours=1), lon=13.5, lat=52.6),
        ]
    )
    places = {
        n: Place(user_id=account.user_id, name=n, place_category="POI", lon=lon, lat=lat)
        for n, lon, lat in [("sel", 10.12345, 47.12345), ("unsel", 10.5, 47.5)]
    }
    spots = {
        n: OvernightSpot(
            user_id=account.user_id, trip_id=trip.id, name=n, lon=lon, lat=lat, nights_count=1, last_stay_at=at
        )
        for n, lon, lat, at in [
            ("old", 11.12345, 48.12345, now - timedelta(hours=96)),
            ("recent", 11.5, 48.5, now - timedelta(hours=10)),
            ("unsel", 11.9, 48.9, now - timedelta(hours=96)),
        ]
    }
    s.add_all([*places.values(), *spots.values()])
    await s.flush()
    media = {f"place:{n}": _media(PlaceMedia, "place_id", p.id, account.user_id) for n, p in places.items()}
    media |= {
        f"spot:{n}": _media(OvernightSpotMedia, "overnight_spot_id", o.id, account.user_id) for n, o in spots.items()
    }
    s.add_all(media.values())
    link = ShareLink(
        user_id=account.user_id,
        trip_id=trip.id,
        name="L",
        token=hash_share_token(TOKEN),
        selected_places=[places["sel"]],
        selected_overnight_spots=[spots["old"], spots["recent"]],
        **{"delay_hours": 72, "blur_meters": 0, **link_kw},
    )
    s.add(link)
    await s.commit()
    return {"places": places, "spots": spots, "media": {k: m.public_id for k, m in media.items()}}


@pytest.mark.asyncio
async def test_spot_after_delay_cutoff_is_hidden_and_not_servable(account: Account):
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        ctx = await _seed(s, account)
        view = await public_share.resolve(s, TOKEN, _request())

        assert [o.name for o in await public_share.spots(s, view)] == ["old"]
        assert not view.can_serve(ctx["spots"]["recent"])
        assert view.can_serve(ctx["spots"]["old"])
        assert await public_share.load_media(s, view, ctx["media"]["spot:recent"]) is None
        assert await public_share.load_media(s, view, ctx["media"]["spot:old"]) is not None
        # positions inside the delay are cut too
        assert len(await public_share.positions(s, view)) == 1


@pytest.mark.asyncio
async def test_unselected_place_or_spot_never_leaks(account: Account):
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        ctx = await _seed(s, account, delay_hours=0)
        view = await public_share.resolve(s, TOKEN, _request())

        assert [p.name for p in await public_share.places(s, view)] == ["sel"]
        assert {o.name for o in await public_share.spots(s, view)} == {"old", "recent"}
        assert not view.can_serve(ctx["places"]["unsel"])
        assert not view.can_serve(ctx["spots"]["unsel"])
        assert await public_share.load_media(s, view, ctx["media"]["place:unsel"]) is None
        assert await public_share.load_media(s, view, ctx["media"]["spot:unsel"]) is None
        assert await public_share.load_media(s, view, ctx["media"]["place:sel"]) is not None


def _snap(coord: float, meters: int, lat: float | None = None) -> float:
    step = meters / (111320 * math.cos(math.radians(lat))) if lat is not None else meters / 111320
    return round(coord / step) * step


@pytest.mark.asyncio
@pytest.mark.parametrize("blur", [0, 500])
async def test_every_coordinate_blurred_iff_blur_on(account: Account, blur: int):
    raw = {"pos": (13.40123, 52.52037), "sel": (10.12345, 47.12345), "old": (11.12345, 48.12345)}
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        await _seed(s, account, blur_meters=blur)
        view = await public_share.resolve(s, TOKEN, _request())
        got = {
            "pos": [(p.lon, p.lat) for p in await public_share.positions(s, view)],
            "sel": [(p.lon, p.lat) for p in await public_share.places(s, view)],
            "old": [(o.lon, o.lat) for o in await public_share.spots(s, view)],
        }
    for key, (lon, lat) in raw.items():
        expected = (lon, lat) if blur == 0 else (_snap(lon, blur, lat=lat), _snap(lat, blur))
        assert got[key] == [expected], key
        if blur:
            assert got[key][0] != (lon, lat)


@pytest.mark.asyncio
async def test_password_gate(account: Account):
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        await _seed(s, account, password_hash=hash_password("pw"))
        link = await public_share.lookup(s, TOKEN)

        with pytest.raises(HTTPException) as e:
            await public_share.resolve(s, TOKEN, _request())
        assert (e.value.status_code, e.value.detail) == (401, "PASSWORD_REQUIRED")

        with pytest.raises(HTTPException) as e:
            await share_unlock.unlock(link, "wrong", Response())
        assert (e.value.status_code, e.value.detail) == (401, "Incorrect password")

        resp = Response()
        await share_unlock.unlock(link, "pw", resp)
        name, value = resp.headers["set-cookie"].split(";", 1)[0].split("=", 1)
        assert name == f"share_unlock_{link.public_id}"
        assert await public_share.resolve(s, TOKEN, _request({name: value}))

        forged = value.split(":")[0] + ":" + "0" * 64
        with pytest.raises(HTTPException):
            await public_share.resolve(s, TOKEN, _request({name: forged}))

        link.password_hash = hash_password("new")  # owner changes password: old cookie is void
        with pytest.raises(HTTPException) as e:
            await public_share.resolve(s, TOKEN, _request({name: value}))
        assert e.value.detail == "PASSWORD_REQUIRED"


@pytest.mark.asyncio
@pytest.mark.parametrize("token", [TOKEN, "tnttest_other"])
async def test_inactive_or_unknown_link_404(account: Account, token: str):
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        await _seed(s, account, is_active=False)
        for call in (public_share.lookup(s, token), public_share.resolve(s, token, _request())):
            with pytest.raises(ShareLinkNotFound) as e:
                await call
            assert str(e.value) == "Share link not found or inactive"


@pytest.mark.asyncio
async def test_past_share_end_clamps_window(account: Account):
    """No link expiry exists: an ended share range still resolves, clamped."""
    share_end = datetime.now(UTC) - timedelta(days=8)
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        await _seed(s, account, delay_hours=0, share_started_at=share_end - timedelta(days=1), share_ended_at=share_end)
        view = await public_share.resolve(s, TOKEN, _request())
        assert view.end == share_end.replace(tzinfo=view.end.tzinfo)
        assert await public_share.positions(s, view) == []
        assert await public_share.spots(s, view) == []


@pytest.mark.parametrize(
    ("token", "tenant"),
    [("tntabc_secret", "tntabc"), ("tntabc_se_cr_et", "tntabc"), ("nounderscore", None), ("_secret", None)],
)
def test_share_token_tenant(token: str, tenant: str | None):
    assert share_token_tenant(token) == tenant


def test_issue_token_round_trips_tenant():
    a, b = issue_token("tntabc"), issue_token("tntabc")
    assert share_token_tenant(a) == share_token_tenant(b) == "tntabc"
    assert a != b


@pytest.mark.asyncio
async def test_share_db_routes_token_to_its_tenant(account: Account):
    other = await _provision_no_underscores("bob-share-view@test.example")
    try:
        for acc in (account, other):
            async with IdentitySessionLocal() as id_s:
                gen = get_share_db(f"{acc.tenant_id}_secret", id_s)
                session = await anext(gen)
                assert await session.scalar(select(User.email)) == acc.email
                await gen.aclose()
    finally:
        await _purge_custom(other.tenant_id)


@pytest.mark.asyncio
@pytest.mark.parametrize("token", ["nounderscore", "tntunknown_secret"])
async def test_share_db_rejects_malformed_or_unknown_tenant(token: str):
    async with IdentitySessionLocal() as id_s:
        with pytest.raises(ShareLinkNotFound) as e:
            await anext(get_share_db(token, id_s))
    assert str(e.value) == "Share link not found or inactive"


@pytest.mark.asyncio
async def test_media_day_order_and_delay_fields(account: Account):
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        ctx = await _seed(s, account)
        place = ctx["places"]["sel"]  # lon 10.12345: +40.5 min solar
        uploaded = await s.scalar(select(PlaceMedia).where(PlaceMedia.place_id == place.id))
        uploaded.created_at = datetime(2026, 1, 4, 1, 20, tzinfo=UTC)  # no Capture time: upload time counts
        night = _media(PlaceMedia, "place_id", place.id, account.user_id)
        night.taken_at = datetime(2026, 1, 3, 1, 20, tzinfo=UTC)  # 02:00 local: still the evening's day
        morning = _media(PlaceMedia, "place_id", place.id, account.user_id)
        morning.taken_at = datetime(2026, 1, 2, 4, 20, tzinfo=UTC)  # 05:00 local: captured earlier, uploaded later
        s.add_all([night, morning])
        await s.commit()

        view = await public_share.resolve(s, TOKEN, _request())
        [out] = await public_share.places(s, view)
        assert [(m.id, m.taken_on) for m in out.media] == [
            (morning.public_id, date(2026, 1, 2)),
            (night.public_id, date(2026, 1, 2)),
            (uploaded.public_id, date(2026, 1, 3)),
        ]
        [spot_out] = await public_share.spots(s, view)
        spot = ctx["spots"]["old"]
        spot_media = await s.scalar(select(OvernightSpotMedia).where(OvernightSpotMedia.overnight_spot_id == spot.id))
        assert [m.taken_on for m in spot_out.media] == [
            solar_date(spot_media.created_at - share_view.DAY_START, spot.lon)
        ]

        page = await public_share.page(s, view)
        # ended_at is the clamped window end: the delay cutoff for an ongoing Trip
        cutoff = datetime.now(UTC) - timedelta(hours=72)
        assert (page.delay_hours, page.ended_at, page.ongoing) == (72, as_utc(view.end), True)
        assert cutoff - timedelta(seconds=60) < page.ended_at <= cutoff


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("trip_ended_ago", "share_ended_ago", "ongoing"),
    [
        (None, None, True),
        (None, timedelta(hours=100), False),  # share end before the delay cutoff
        (None, timedelta(hours=10), True),  # share end after the cutoff: still to come
        (timedelta(hours=100), None, False),
        (timedelta(hours=10), None, True),  # ended within the delay: the last hours still come
    ],
    ids=["ongoing", "share_end_cuts", "share_end_later", "trip_ended", "trip_ended_within_delay"],
)
async def test_ongoing_flag(account: Account, trip_ended_ago, share_ended_ago, ongoing):
    now = datetime.now(UTC)
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        share_ended_at = now - share_ended_ago if share_ended_ago else None
        await _seed(s, account, share_ended_at=share_ended_at)
        if trip_ended_ago:
            trip = await s.scalar(select(Trip))
            trip.ended_at = now - trip_ended_ago
            await s.commit()
            s.expire_all()  # reload ended_at as stored, like a fresh request
        link = await s.scalar(select(ShareLink))
        for view in (await public_share.resolve(s, TOKEN, _request()), await public_share.preview(s, link)):
            assert (await public_share.page(s, view)).ongoing is ongoing
