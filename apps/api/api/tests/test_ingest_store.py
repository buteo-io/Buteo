"""Core ingest seam: device authorization and fix storage, no transport."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest
from sqlalchemy import select, update
from tracker_core.store.identity_db import GPSDevice, IdentitySessionLocal
from tracker_core.store.ingest import AuthStatus, DeviceAuth, PositionData, authorize, ingest_fixes
from tracker_core.store.models import Device, Position
from tracker_core.store.tenant_db_manager import tenant_db_manager
from tracker_core.timeutil import as_utc

from .conftest import Account


def _fix(ts: int = 1700000000) -> PositionData:
    return PositionData(time_id=datetime.fromtimestamp(ts, tz=UTC), lat=52.5, lon=13.4)


async def _positions(tenant_id: str) -> list[Position]:
    async with tenant_db_manager.get_tenant_session(tenant_id) as s:
        return list((await s.scalars(select(Position))).all())


async def test_authorize_ok(account: Account):
    auth = await authorize(account.device_imei)
    assert auth.status is AuthStatus.OK
    assert auth.tenant_id == account.tenant_id
    assert auth.device_id == account.device_id


async def test_authorize_unknown_imei():
    auth = await authorize("999999999999999")
    assert auth.status is AuthStatus.UNKNOWN_TENANT


async def test_authorize_routed_imei_without_device_row(account: Account):
    imei = "888888888888888"
    async with IdentitySessionLocal() as id_s:
        id_s.add(GPSDevice(imei=imei, tenant_id=account.tenant_id))
        await id_s.commit()
    auth = await authorize(imei)
    assert auth.status is AuthStatus.UNKNOWN_DEVICE


async def test_authorize_revoked(account: Account):
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        await s.execute(
            update(Device).where(Device.id == account.device_id).values(revoked_at=datetime.now(tz=UTC)),
        )
        await s.commit()
    auth = await authorize(account.device_imei)
    assert auth.status is AuthStatus.REVOKED


async def test_ingest_fixes_rejects_non_ok_auth():
    with pytest.raises(ValueError):
        await ingest_fixes(DeviceAuth(AuthStatus.REVOKED), [_fix()])


async def test_ingest_fixes_empty_list(account: Account):
    auth = await authorize(account.device_imei)
    assert await ingest_fixes(auth, []) == 0
    assert await _positions(account.tenant_id) == []


async def test_ingest_fixes_stores_under_device_tenant(account: Account, other_account: Account):
    auth = await authorize(account.device_imei)
    written = await ingest_fixes(auth, [_fix(), _fix(1700000060)])

    assert written == 2
    rows = await _positions(account.tenant_id)
    assert [r.device_id for r in rows] == [account.device_id] * 2
    assert await _positions(other_account.tenant_id) == []
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        d = await s.get(Device, account.device_id)
        last_seen = as_utc(d.last_seen_at)
    assert last_seen == datetime.fromtimestamp(1700000060, tz=UTC)


async def test_ingest_fixes_skips_already_stored_and_in_batch_duplicates(account: Account):
    auth = await authorize(account.device_imei)
    assert await ingest_fixes(auth, [_fix(), _fix(), _fix(1700000060)]) == 2
    # Resent batch (lost ACK) plus one new fix: only the new one is stored.
    assert await ingest_fixes(auth, [_fix(), _fix(1700000060), _fix(1700000120)]) == 1
    rows = await _positions(account.tenant_id)
    assert sorted(as_utc(r.time_id).timestamp() for r in rows) == [1700000000, 1700000060, 1700000120]


async def test_ingest_fixes_keeps_same_time_at_other_coords(account: Account):
    auth = await authorize(account.device_imei)
    moved = PositionData(time_id=_fix().time_id, lat=52.5001, lon=13.4)
    assert await ingest_fixes(auth, [_fix(), moved]) == 2
