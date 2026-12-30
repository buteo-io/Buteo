"""Characterization tests for owner-side /share-links/{id} endpoints."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import select
from tracker_core.store.models import OvernightSpot, ShareLink, Trip, User
from tracker_core.store.tenant_db_manager import tenant_db_manager

from . import helpers
from .conftest import Account
from .helpers import _link

account = helpers.account  # pytest fixture; tenant id without underscores, so share tokens resolve


async def _foreign_link_id(account: Account) -> str:
    """Share link owned by another user inside the same tenant DB."""
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        other = User(email=f"{uuid.uuid4().hex}@test.example")
        s.add(other)
        await s.flush()
        trip_id = await s.scalar(select(Trip.id))
        link = ShareLink(user_id=other.id, trip_id=trip_id, token=uuid.uuid4().hex, name="foreign")
        s.add(link)
        await s.commit()
        return link.public_id


def _calls(link_id: str) -> list[tuple[str, str, dict | None]]:
    return [
        ("GET", f"/share-links/{link_id}/preview", None),
        ("PATCH", f"/share-links/{link_id}", {"description": "x"}),
        ("POST", f"/share-links/{link_id}/rotate", None),
        ("DELETE", f"/share-links/{link_id}", None),
    ]


@pytest.mark.asyncio
async def test_unknown_and_foreign_links(authed: httpx.AsyncClient, account: Account):
    await _link(authed, account)
    missing = "shl" + str(uuid.uuid4())
    for method, url, body in _calls(missing):
        r = await authed.request(method, url, json=body)
        assert (r.status_code, r.json()) == (404, {"detail": "Share link not found"}), (method, url)

    foreign = await _foreign_link_id(account)
    for method, url, body in _calls(foreign):
        r = await authed.request(method, url, json=body)
        assert (r.status_code, r.json()) == (403, {"detail": "Forbidden"}), (method, url)


async def _listed(authed: httpx.AsyncClient, link_id: str) -> dict | None:
    r = await authed.get("/share-links")
    assert r.status_code == 200, r.text
    return next((x for x in r.json() if x["id"] == link_id), None)


@pytest.mark.asyncio
async def test_list_patch_rotate_deactivate_delete(authed: httpx.AsyncClient, account: Account):
    link = await _link(authed, account)
    url = f"/share-links/{link['id']}"
    expected = {k: v for k, v in link.items() if k != "token"}

    assert await _listed(authed, link["id"]) == expected

    r = await authed.patch(url, json={"description": "new"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["description"] == "new"
    assert body["trip_id"] == link["trip_id"]
    assert body["updated_at"] >= link["updated_at"]

    r = await authed.post(f"{url}/rotate")
    assert r.status_code == 200, r.text
    rotated = r.json()
    assert rotated["token"] != link["token"]
    assert rotated["trip_id"] == link["trip_id"]
    assert rotated["description"] == "new"
    assert (await authed.get(f"/share/{link['token']}")).status_code == 404
    assert (await authed.get(f"/share/{rotated['token']}")).status_code == 200

    r = await authed.patch(url, json={"is_active": False})
    assert r.status_code == 200, r.text
    assert (await _listed(authed, link["id"]))["is_active"] is False

    r = await authed.delete(url)
    assert r.status_code == 204
    assert await _listed(authed, link["id"]) is None


@pytest.mark.asyncio
async def test_preview_needs_auth(authed: httpx.AsyncClient, account: Account):
    """Unknown (404) and foreign (403) links: see test_unknown_and_foreign_links."""
    link = await _link(authed, account)
    r = await authed.get(f"/share-links/{link['id']}/preview")
    assert r.status_code == 200, r.text

    authed.cookies.clear()
    assert (await authed.get(f"/share-links/{link['id']}/preview")).status_code == 401


async def _trip_with_place_and_spot(
    authed: httpx.AsyncClient, account: Account, name: str, ended_at: datetime | None = None
) -> tuple[str, str, str]:
    start = (ended_at or datetime.now(UTC)) - timedelta(days=1)
    r = await authed.post(
        "/trips",
        json={
            "device_id": str(account.device_pid),
            "name": name,
            "started_at": start.isoformat(),
            "ended_at": ended_at.isoformat() if ended_at else None,
        },
    )
    assert r.status_code == 200, r.text
    trip_pid = r.json()["id"]
    r = await authed.post(
        "/places", json={"name": name, "lon": 10.0, "lat": 47.0, "place_category": "POI", "trip_ids": [trip_pid]}
    )
    assert r.status_code == 200, r.text
    place_pid = r.json()["id"]
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        trip_id = await s.scalar(select(Trip.id).where(Trip.public_id == trip_pid))
        spot = OvernightSpot(
            user_id=account.user_id,
            trip_id=trip_id,
            name=name,
            lon=11.0,
            lat=48.0,
            nights_count=1,
            last_stay_at=start,
        )
        s.add(spot)
        await s.commit()
        return trip_pid, place_pid, spot.public_id


@pytest.mark.asyncio
async def test_patch_trip_clears_old_selections(authed: httpx.AsyncClient, account: Account):
    # A device can have only one ongoing trip, so A is a finished one.
    trip_a, place_a, spot_a = await _trip_with_place_and_spot(
        authed, account, "A", ended_at=datetime.now(UTC) - timedelta(days=5)
    )
    trip_b, place_b, spot_b = await _trip_with_place_and_spot(authed, account, "B")
    r = await authed.post(
        "/share-links",
        json={"trip_id": trip_a, "name": "L", "place_ids": [place_a], "overnight_spot_ids": [spot_a]},
    )
    assert r.status_code == 201, r.text
    url = f"/share-links/{r.json()['id']}"

    # Same trip: selections stay.
    r = await authed.patch(url, json={"trip_id": trip_a})
    assert r.status_code == 200, r.text
    assert (r.json()["place_ids"], r.json()["overnight_spot_ids"]) == ([place_a], [spot_a])

    # Ids are checked against the new trip, not the old one.
    r = await authed.patch(url, json={"trip_id": trip_b, "place_ids": [place_a]})
    assert r.status_code == 404, r.text
    unchanged = await _listed(authed, url.rsplit("/", 1)[1])
    assert (unchanged["trip_id"], unchanged["place_ids"], unchanged["overnight_spot_ids"]) == (
        trip_a,
        [place_a],
        [spot_a],
    )

    r = await authed.patch(url, json={"trip_id": trip_b, "place_ids": [place_b], "overnight_spot_ids": [spot_b]})
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["trip_id"], body["place_ids"], body["overnight_spot_ids"]) == (trip_b, [place_b], [spot_b])

    # Changing trip alone drops the old trip's selections.
    r = await authed.patch(url, json={"trip_id": trip_a})
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["trip_id"], body["place_ids"], body["overnight_spot_ids"]) == (trip_a, [], [])
    assert await _listed(authed, body["id"]) == body
