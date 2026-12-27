"""0008 adds trip_summaries, cascading with its Trip; downgrade drops it."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from alembic import command

from .test_share_link_migration import _cfg


def test_trip_summaries_up_and_down(tmp_path: Path) -> None:
    db_path = tmp_path / "tenant.db"
    cfg = _cfg(db_path)
    command.upgrade(cfg, "head")
    with sqlite3.connect(db_path) as conn:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute(
            "INSERT INTO users (id, public_id, email, created_at, updated_at) VALUES (1, 'u', 'a@b.c', '2026-01-01', '2026-01-01')"
        )
        conn.execute(
            "INSERT INTO entities (id, public_id, user_id, type, name, created_at, updated_at) VALUES (1, 'e', 1, 'vehicle', 'v', '2026-01-01', '2026-01-01')"
        )
        conn.execute(
            "INSERT INTO devices (id, public_id, entity_id, imei, name, created_at, updated_at) VALUES (1, 'd', 1, '1', 'd', '2026-01-01', '2026-01-01')"
        )
        conn.execute(
            "INSERT INTO trips (id, public_id, device_id, name, started_at, created_at, updated_at) VALUES (1, 't', 1, 't', '2026-01-01', '2026-01-01', '2026-01-01')"
        )
        conn.execute(
            "INSERT INTO trip_summaries (trip_id, distance_km, moving_s, track, fingerprint, computed_at) "
            "VALUES (1, 1.5, 60, '[[13.0, 52.0]]', 'fp', '2026-01-01')"
        )
        conn.execute("DELETE FROM trips WHERE id = 1")
        assert conn.execute("SELECT count(*) FROM trip_summaries").fetchone()[0] == 0

    command.downgrade(cfg, "0007")
    with sqlite3.connect(db_path) as conn:
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        assert "trip_summaries" not in tables
        assert "trips" in tables
