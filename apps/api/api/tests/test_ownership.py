"""``trips_of`` scopes Trips to their owner via Device -> Entity, within one tenant DB."""

from __future__ import annotations

from datetime import UTC, datetime

from api.ownership import trips_of
from sqlalchemy import select
from tracker_core.store.models import Device, Entity, Trip, User
from tracker_core.store.tenant_db_manager import tenant_db_manager

from .conftest import Account


async def test_trips_of_only_returns_the_users_own_trips(account: Account) -> None:
    started = datetime(2026, 1, 1, tzinfo=UTC)
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        mine = Trip(device_id=account.device_id, name="mine", started_at=started)
        other = User(email="other-in-same-tenant@example.com")
        s.add_all([mine, other])
        await s.flush()
        ent = Entity(user_id=other.id, type="vehicle", name="Other van")
        s.add(ent)
        await s.flush()
        dev = Device(entity_id=ent.id, imei="999999999999999", name="Other")
        s.add(dev)
        await s.flush()
        theirs = Trip(device_id=dev.id, name="theirs", started_at=started)
        s.add(theirs)
        await s.commit()

        me = await s.scalar(select(User).where(User.id == account.user_id))
        assert [t.name for t in (await s.scalars(trips_of(me))).all()] == ["mine"]
        assert [t.name for t in (await s.scalars(trips_of(other))).all()] == ["theirs"]
