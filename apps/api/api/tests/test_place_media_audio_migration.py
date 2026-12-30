"""0010 lets place_media hold audio, as the model and overnight_spot_media already do."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest
from alembic import command

from .helpers import _cfg


def _insert(conn: sqlite3.Connection, public_id: str, media_type: str) -> None:
    conn.execute(
        "INSERT INTO place_media (public_id, place_id, user_id, filename_original, filename_stored, media_type,"
        " mime_type, size_bytes, created_at) VALUES (?, 1, 1, 'a', 'a', ?, 'x/y', 1, '2026-01-01')",
        (public_id, media_type),
    )


def test_upgrade_allows_audio_and_still_rejects_unknown_types(tmp_path: Path) -> None:
    db_path = tmp_path / "tenant.db"
    cfg = _cfg(db_path)
    command.upgrade(cfg, "0009")
    with sqlite3.connect(db_path) as conn:
        _insert(conn, "img", "image")
        with pytest.raises(sqlite3.IntegrityError):
            _insert(conn, "aud", "audio")

    command.upgrade(cfg, "head")
    with sqlite3.connect(db_path) as conn:
        _insert(conn, "aud", "audio")
        with pytest.raises(sqlite3.IntegrityError):
            _insert(conn, "bad", "text")
        conn.execute("DELETE FROM place_media WHERE media_type = 'audio'")

    command.downgrade(cfg, "0009")
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT public_id FROM place_media").fetchall() == [("img",)]
        with pytest.raises(sqlite3.IntegrityError):
            _insert(conn, "aud", "audio")
