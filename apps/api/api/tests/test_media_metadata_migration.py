"""0005 adds private capture metadata to existing media tables, without touching legacy rows."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest
from alembic import command

from .test_share_link_migration import _cfg

TABLES = {"place_media": "place_id", "overnight_spot_media": "overnight_spot_id"}


def _insert(conn: sqlite3.Connection, table: str, public_id: str, sha: str | None = None) -> None:
    cols = f"public_id, {TABLES[table]}, user_id, filename_original, filename_stored, media_type, mime_type, size_bytes, created_at"
    values = [public_id, 1, 1, "a.jpg", f"{public_id}.jpg", "image", "image/jpeg", 1, "2026-01-01"]
    if sha is not None:
        cols += ", sha256_original"
        values.append(sha)
    conn.execute(f"INSERT INTO {table} ({cols}) VALUES ({', '.join('?' * len(values))})", values)


@pytest.mark.parametrize("table", TABLES)
def test_upgrade_keeps_legacy_rows_and_enforces_unique_hash_per_user(tmp_path: Path, table: str) -> None:
    db_path = tmp_path / "tenant.db"
    cfg = _cfg(db_path)
    command.upgrade(cfg, "0004")
    with sqlite3.connect(db_path) as conn:
        _insert(conn, table, "legacy")

    command.upgrade(cfg, "head")
    with sqlite3.connect(db_path) as conn:
        row = conn.execute(
            f"SELECT taken_at, lat, lon, sha256_original FROM {table} WHERE public_id = 'legacy'"
        ).fetchone()
        assert row == (None, None, None, None)
        _insert(conn, table, "legacy2")  # many rows without a hash are fine
        _insert(conn, table, "first", sha="a" * 64)
        with pytest.raises(sqlite3.IntegrityError):
            _insert(conn, table, "dupe", sha="a" * 64)

    command.downgrade(cfg, "0004")
    with sqlite3.connect(db_path) as conn:
        cols = {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}
        assert not {"taken_at", "lat", "lon", "sha256_original"} & cols
        assert conn.execute(f"SELECT count(*) FROM {table}").fetchone()[0] == 3
