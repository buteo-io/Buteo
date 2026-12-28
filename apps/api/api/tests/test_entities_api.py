from __future__ import annotations

import httpx
import pytest


@pytest.mark.asyncio
async def test_entities_listing(authed: httpx.AsyncClient):
    """GET /entities returns the user's entities and attached devices."""
    r = await authed.get("/entities")
    assert r.status_code == 200, r.text
    data = r.json()
    assert len(data) == 1
    ent = data[0]
    assert ent["name"] == "Campervan"
    assert ent["type"] == "vehicle"
    assert len(ent["devices"]) == 1
    dev = ent["devices"][0]
    assert dev["name"].startswith("Camper-")
