"""share_links.blur_meters DB default must match the ORM default (50)."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest
import tracker_core
from alembic import command
from alembic.config import Config


def _cfg(db_path: Path) -> Config:
    root = Path(tracker_core.__file__).resolve().parent
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "alembic" / "core_alembic"))
    cfg.set_main_option("sqlalchemy.url", f"sqlite+aiosqlite:///{db_path}")
    return cfg


def _insert_raw_and_read_blur(db_path: Path, public_id: str) -> int:
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO share_links (public_id, token, user_id, trip_id, name, created_at, updated_at) "
            "VALUES (?, ?, 1, 1, 'raw', '2026-01-01', '2026-01-01')",
            (public_id, public_id),
        )
        return conn.execute("SELECT blur_meters FROM share_links WHERE public_id = ?", (public_id,)).fetchone()[0]


def test_blur_meters_server_default_up_and_down(tmp_path: Path) -> None:
    db_path = tmp_path / "tenant.db"
    cfg = _cfg(db_path)

    command.upgrade(cfg, "head")
    assert _insert_raw_and_read_blur(db_path, "up") == 50
    # SQLite batch mode rebuilds the table; CHECK constraints must survive it.
    with pytest.raises(sqlite3.IntegrityError), sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE share_links SET blur_meters = -1 WHERE public_id = 'up'")

    command.downgrade(cfg, "0002")
    assert _insert_raw_and_read_blur(db_path, "down") == 0
    # Existing rows keep their stored value across the migration.
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT blur_meters FROM share_links WHERE public_id = 'up'").fetchone()[0] == 50
