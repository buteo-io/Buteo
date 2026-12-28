"""Device GPX export."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import httpx
from tracker_core.store.models import Position
from tracker_core.store.tenant_db_manager import tenant_db_manager

from .conftest import Account


async def _seed_drive(account: Account) -> tuple[datetime, datetime]:
    """Seed ~10 minutes of driving + 15 minutes stopped."""
    base = datetime(2025, 5, 1, 9, tzinfo=UTC)
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        for i in range(11):
            s.add(
                Position(
                    device_id=account.device_id,
                    time_id=base + timedelta(minutes=i),
                    lon=13.0 + i * 0.001,
                    lat=52.0,
                    speed=60.0,
                ),
            )
        for i in range(11, 26):  # 15 min stopped at end-point -> closes trip
            s.add(
                Position(
                    device_id=account.device_id,
                    time_id=base + timedelta(minutes=i),
                    lon=13.01,
                    lat=52.0,
                    speed=0.0,
                ),
            )
        await s.commit()
    return base, base + timedelta(minutes=25)


async def test_export_gpx_attachment(
    authed: httpx.AsyncClient,
    account: Account,
):
    await _seed_drive(account)
    r = await authed.get(f"/devices/{account.device_pid}/export.gpx")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("application/gpx+xml")
    assert "attachment" in r.headers["content-disposition"]
    assert "<gpx" in r.text


async def test_export_gpx_404_other_user(
    other_authed: httpx.AsyncClient,
    account: Account,
):
    r = await other_authed.get(f"/devices/{account.device_pid}/export.gpx")
    assert r.status_code == 404


async def test_export_gpx_404_unknown_device(authed: httpx.AsyncClient):
    r = await authed.get(f"/devices/dev{uuid.uuid4()}/export.gpx")
    assert r.status_code == 404


async def test_window_over_point_cap_is_413(
    authed: httpx.AsyncClient,
    account: Account,
    monkeypatch,
):
    from tracker_core import queries

    monkeypatch.setattr(queries, "MAX_ANALYTICS_POINTS", 5)
    await _seed_drive(account)
    r = await authed.get(f"/devices/{account.device_pid}/export.gpx")
    assert r.status_code == 413
    assert r.json() == {
        "detail": "Window contains more than 5 positions. Narrow the date range and try again.",
    }
