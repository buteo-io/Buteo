"""Characterization tests for owner-side /share-links/{id} endpoints."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

import httpx
import pytest
from sqlalchemy import select
from tracker_core.store.models import ShareLink, Trip, User
from tracker_core.store.tenant_db_manager import tenant_db_manager

from . import test_public_share_media as _share_media
from .conftest import Account

account = _share_media.account  # tenant id without underscores, so share tokens resolve


async def _link(authed: httpx.AsyncClient, account: Account) -> dict:
    r = await authed.post(
        "/trips",
        json={"device_id": str(account.device_pid), "name": "T", "started_at": datetime.now(UTC).isoformat()},
    )
    assert r.status_code == 200, r.text
    r = await authed.post("/share-links", json={"trip_id": r.json()["id"], "name": "L", "delay_hours": 0})
    assert r.status_code == 201, r.text
    return r.json()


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
        ("GET", f"/share-links/{link_id}", None),
        ("PATCH", f"/share-links/{link_id}", {"description": "x"}),
        ("POST", f"/share-links/{link_id}/rotate", None),
        ("POST", f"/share-links/{link_id}/revoke", None),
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


@pytest.mark.asyncio
async def test_get_patch_rotate_revoke_delete(authed: httpx.AsyncClient, account: Account):
    link = await _link(authed, account)
    url = f"/share-links/{link['id']}"
    expected = {k: v for k, v in link.items() if k != "token"}

    r = await authed.get(url)
    assert r.status_code == 200, r.text
    assert r.json() == expected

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

    r = await authed.post(f"{url}/revoke")
    assert r.status_code == 204
    assert (await authed.get(url)).json()["is_active"] is False
    assert (await authed.post(f"{url}/revoke")).status_code == 204

    r = await authed.delete(url)
    assert r.status_code == 204
    assert (await authed.get(url)).status_code == 404


@pytest.mark.asyncio
async def test_preview_auth_and_ownership(authed: httpx.AsyncClient, client: httpx.AsyncClient, account: Account):
    link = await _link(authed, account)
    r = await authed.get(f"/share-links/{link['id']}/preview")
    assert r.status_code == 200, r.text

    foreign = await _foreign_link_id(account)
    r = await authed.get(f"/share-links/{foreign}/preview")
    assert (r.status_code, r.json()) == (404, {"detail": "Share link not found"})

    authed.cookies.clear()
    assert (await authed.get(f"/share-links/{link['id']}/preview")).status_code == 401
