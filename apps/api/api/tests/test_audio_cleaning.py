"""Audio cleaning on upload: re-wrapped without metadata (ADR 0001), on Places and Overnight spots."""

from __future__ import annotations

import hashlib
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
from tracker_core.store.models import OvernightSpotMedia, PlaceMedia

from . import helpers
from .conftest import Account
from .helpers import M4A, MP3, STRUCTURAL_TAGS, _place, _probe_tags, _row, _spot, _upload, needs_ffmpeg

account = helpers.account  # pytest fixture
data_dir = helpers.data_dir  # pytest fixture

pytestmark = [pytest.mark.asyncio, needs_ffmpeg]


async def _served_tags(authed: httpx.AsyncClient, media_id: str, tmp_path: Path, suffix: str) -> tuple[set, bytes]:
    served = await authed.get(f"/media/{media_id}/serve")
    assert served.status_code == 200
    f = tmp_path / f"served{suffix}"
    f.write_bytes(served.content)
    return _probe_tags(f), served.content


async def test_m4a_on_a_place_is_stored_without_location(
    authed: httpx.AsyncClient, account: Account, data_dir: Path, tmp_path: Path
):
    media = await _upload(authed, f"/places/{await _place(authed)}/media", M4A, "audio/x-m4a", "memo.m4a")
    assert media["media_type"] == "audio"

    row = await _row(account, PlaceMedia, media["id"])
    assert row.sha256_original == hashlib.sha256(M4A).hexdigest()
    assert (row.lat, row.lon) == (pytest.approx(52.5), pytest.approx(13.4))
    assert row.taken_at.replace(tzinfo=UTC) == datetime(2026, 1, 14, 12, 30, tzinfo=UTC)

    tags, content = await _served_tags(authed, media["id"], tmp_path, ".m4a")
    assert tags <= STRUCTURAL_TAGS
    assert b"+52.5" not in content and b"secret" not in content


async def test_mp3_on_an_overnight_spot_is_stored_without_id3_tags(
    authed: httpx.AsyncClient, account: Account, data_dir: Path, tmp_path: Path
):
    _, spot_id = await _spot(authed, account)
    media = await _upload(authed, f"/overnight-spots/{spot_id}/media", MP3, "audio/mpeg", "song.mp3")

    row = await _row(account, OvernightSpotMedia, media["id"])
    assert row.filename_stored.endswith(".mp3")
    tags, content = await _served_tags(authed, media["id"], tmp_path, ".mp3")
    assert tags == set()
    assert b"+52.5" not in content and b"secret" not in content


async def test_unreadable_audio_is_rejected(authed: httpx.AsyncClient, data_dir: Path):
    r = await authed.post(
        f"/places/{await _place(authed)}/media", files={"file": ("a.ogg", b"OggS" + b"\x00" * 32, "audio/ogg")}
    )
    assert r.status_code == 400, r.text
    assert r.json()["detail"] == "could not read audio"
    assert not list((data_dir / "uploads").rglob("*.ogg"))
