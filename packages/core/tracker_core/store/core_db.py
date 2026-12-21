"""Declarative base, engine factory and Alembic bootstrap shared by Core (tenant) and Identity DBs.

Exposes:
    - :class:`CoreBase` — the declarative base for core models.
    - :func:`make_engine` — async engine with the SQLite pragmas every DB needs.
    - :func:`upgrade_to_head` — runs one Alembic environment to head.
    - :func:`init_core_db` — runs Alembic migrations on a specific database (idempotent).

Sessions come from :meth:`tracker_core.store.tenant_db_manager.TenantDatabaseManager.get_tenant_session`,
which also tracks which databases were already migrated in this runtime.
"""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import event
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy.pool import NullPool

logger = logging.getLogger(__name__)

_SQLITE_BUSY_TIMEOUT_MS = 6_000
_ALEMBIC_DIR = Path(__file__).resolve().parent.parent / "alembic"


class CoreBase(DeclarativeBase):
    """Declarative base shared by every ORM model in core database."""


def make_engine(url: str) -> AsyncEngine:
    """Create an async engine; SQLite gets WAL, foreign keys and a busy timeout."""
    if not url.startswith("sqlite"):
        return create_async_engine(url, future=True, poolclass=NullPool)

    # Default queue pool: one connection per session, so sessions never share a transaction.
    engine = create_async_engine(url, future=True)

    @event.listens_for(engine.sync_engine, "connect")
    def _set_sqlite_pragmas(dbapi_conn, _connection_record):
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute(f"PRAGMA busy_timeout={_SQLITE_BUSY_TIMEOUT_MS}")
        cursor.close()

    return engine


async def upgrade_to_head(name: str, database_url: str) -> None:
    """Run the ``<name>_alembic`` environment (``core`` or ``identity``) to head. Idempotent."""
    cfg = Config()  # no .ini file: everything alembic needs is set here
    cfg.set_main_option("script_location", str(_ALEMBIC_DIR / f"{name}_alembic"))
    cfg.set_main_option("sqlalchemy.url", database_url)
    url = make_url(database_url).render_as_string(hide_password=True)
    logger.info("alembic_upgrade", extra={"db": name, "url": url})
    # Alembic is sync; run in a thread so we don't block the loop on startup.
    await asyncio.to_thread(command.upgrade, cfg, "head")
    logger.info("alembic_upgrade_complete", extra={"db": name})


async def init_core_db(database_url: str) -> None:
    """Run Alembic migrations to head. Idempotent.

    All schema changes flow through core_alembic/versions/* so dev and prod converge.
    """
    await upgrade_to_head("core", database_url)
