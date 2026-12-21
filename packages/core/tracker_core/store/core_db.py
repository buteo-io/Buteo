"""Declarative base + Alembic bootstrap for Core (tenant) databases.

Exposes:
    - :class:`CoreBase` — the declarative base for core models.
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
from sqlalchemy.engine import make_url
from sqlalchemy.orm import DeclarativeBase

logger = logging.getLogger(__name__)


class CoreBase(DeclarativeBase):
    """Declarative base shared by every ORM model in core database."""


async def init_core_db(database_url: str) -> None:
    """Run Alembic migrations to head. Idempotent.

    All schema changes flow through core_alembic/versions/* so dev and prod converge.
    """
    cfg_path = Path(__file__).resolve().parent.parent / "alembic.ini"
    cfg = Config(str(cfg_path))
    cfg.set_main_option("script_location", str(cfg_path.parent / "alembic" / "core_alembic"))
    cfg.set_main_option("sqlalchemy.url", database_url)
    logger.info("core_alembic_upgrade", extra={"url": make_url(database_url).render_as_string(hide_password=True)})
    # Alembic is sync; run in a thread so we don't block the loop on startup.
    await asyncio.to_thread(command.upgrade, cfg, "head")
    logger.info("Core Alembic upgrade complete")
