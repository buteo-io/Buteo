"""Tenant session seam: migrate-on-first-use and the schema a fresh tenant DB gets."""

from __future__ import annotations

import asyncio
import sqlite3
import uuid
from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from alembic import command
from sqlalchemy import text
from tracker_core.internal.appctx.config import AppConfig
from tracker_core.store.tenant_db_manager import tenant_db_manager

from .test_share_link_migration import _cfg

_INDEX_SQL = "SELECT sql FROM sqlite_master WHERE type='index' AND name='ux_trips_one_ongoing_per_device'"


@pytest.fixture
async def tenant_id() -> AsyncIterator[str]:
    tid = f"seam{uuid.uuid4().hex}"
    await tenant_db_manager.clear_cache()
    yield tid
    await tenant_db_manager.clear_cache()
    for suffix in ("", "-wal", "-shm"):
        (Path(AppConfig.data_dir) / f"tnt{tid}.db{suffix}").unlink(missing_ok=True)


async def test_migrates_once_per_runtime(tenant_id: str, monkeypatch: pytest.MonkeyPatch):
    calls: list[str] = []
    real_upgrade = command.upgrade

    def counting_upgrade(cfg, rev):
        calls.append(cfg.get_main_option("sqlalchemy.url"))
        real_upgrade(cfg, rev)

    monkeypatch.setattr(command, "upgrade", counting_upgrade)

    async def open_session() -> None:
        async with tenant_db_manager.get_tenant_session(tenant_id) as s:
            await s.execute(text("SELECT 1"))

    await asyncio.gather(open_session(), open_session())
    await open_session()

    assert calls == [tenant_db_manager.get_tenant_url(tenant_id)]


async def test_fresh_tenant_db_has_one_ongoing_trip_index(tenant_id: str):
    async with tenant_db_manager.get_tenant_session(tenant_id) as s:
        sql = await s.scalar(text(_INDEX_SQL))
    assert sql is not None
    assert "UNIQUE" in sql.upper()
    assert "WHERE ENDED_AT IS NULL" in " ".join(sql.upper().split())


@pytest.mark.parametrize("has_index", [True, False])
def test_0004_upgrades_db_with_or_without_index(tmp_path: Path, has_index: bool):
    db_path = tmp_path / "tenant.db"
    cfg = _cfg(db_path)
    command.upgrade(cfg, "0003")
    if not has_index:
        with sqlite3.connect(db_path) as conn:
            conn.execute("DROP INDEX ux_trips_one_ongoing_per_device")

    command.upgrade(cfg, "head")

    with sqlite3.connect(db_path) as conn:
        (sql,) = conn.execute(_INDEX_SQL).fetchone()
    assert "WHERE ENDED_AT IS NULL" in " ".join(sql.upper().split())


async def test_concurrent_sessions_do_not_share_a_transaction(tenant_id: str):
    async with tenant_db_manager.get_tenant_session(tenant_id) as s:
        await s.execute(text("CREATE TABLE probe (x INTEGER)"))
        await s.commit()

    async with (
        tenant_db_manager.get_tenant_session(tenant_id) as a,
        tenant_db_manager.get_tenant_session(tenant_id) as b,
    ):
        await a.execute(text("INSERT INTO probe VALUES (1)"))
        # b must not see a's uncommitted write
        assert await b.scalar(text("SELECT count(*) FROM probe")) == 0
        await a.rollback()
