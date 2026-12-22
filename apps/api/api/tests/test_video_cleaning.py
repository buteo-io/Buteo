"""Video cleaning on upload: re-wrapped without metadata, never re-encoded.

The fixture is a tiny iPhone-style MOV (``ftyp`` at offset 4) carrying an
ISO 6709 location atom, an Apple creation date and other QuickTime tags.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
from tracker_core.store.models import PlaceMedia

from .conftest import Account
from .test_media_cleaning import _place, _row, _upload, account, data_dir  # noqa: F401

pytestmark = pytest.mark.asyncio

MOV = (Path(__file__).parent / "fixtures" / "iphone-location.mov").read_bytes()
needs_ffmpeg = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg not installed")

# Container/handler fields ffmpeg reports for any MOV; they carry no capture metadata.
STRUCTURAL_TAGS = {"major_brand", "minor_version", "compatible_brands", "handler_name", "vendor_id"}


def _probe_tags(path: Path) -> set[str]:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format_tags:stream_tags", "-of", "json", str(path)],
        check=True,
        capture_output=True,
    ).stdout
    info = json.loads(out)
    tags = set(info["format"].get("tags", {}))
    for stream in info["streams"]:
        tags |= set(stream.get("tags", {}))
    return tags


def _stream_hashes(path: Path) -> bytes:
    return subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-map", "0", "-c", "copy", "-f", "streamhash", "-"],
        check=True,
        capture_output=True,
    ).stdout


def _stored_files(root: Path) -> list[Path]:
    return [p for p in (root / "uploads").rglob("*") if p.is_file()]


@needs_ffmpeg
async def test_iphone_mov_is_stored_without_metadata_and_not_reencoded(
    authed: httpx.AsyncClient,
    account: Account,  # noqa: F811
    data_dir: Path,  # noqa: F811
    tmp_path: Path,
):
    original = tmp_path / "original.mov"
    original.write_bytes(MOV)
    assert {"location", "com.apple.quicktime.location.ISO6709", "creation_time"} <= _probe_tags(original)

    media = await _upload(authed, f"/places/{await _place(authed)}/media", MOV, "video/quicktime", "IMG_0001.MOV")
    assert media["media_type"] == "video"
    assert media["mime_type"] == "video/quicktime"

    row = await _row(account, PlaceMedia, media["id"])
    assert row.sha256_original == hashlib.sha256(MOV).hexdigest()
    assert row.lat == pytest.approx(52.5)
    assert row.lon == pytest.approx(13.4)
    assert row.taken_at.replace(tzinfo=UTC) == datetime(2026, 1, 14, 13, 30, tzinfo=UTC)
    assert row.filename_stored.endswith(".mov")

    served = await authed.get(f"/media/{media['id']}/serve")
    assert served.status_code == 200
    assert row.size_bytes == len(served.content)
    stored = tmp_path / "stored.mov"
    stored.write_bytes(served.content)
    assert _probe_tags(stored) <= STRUCTURAL_TAGS
    assert b"+52.5" not in served.content
    assert b"com.apple.quicktime" not in served.content
    assert _stream_hashes(stored) == _stream_hashes(original)


@needs_ffmpeg
async def test_pre_2000_creation_time_is_not_taken_as_capture_time(
    authed: httpx.AsyncClient,
    account: Account,  # noqa: F811
    tmp_path: Path,
):
    """A bogus tool-default date would make the video visible through a Share link at once."""
    mp4 = tmp_path / "epoch.mp4"
    src = ["-f", "lavfi", "-i", "testsrc=size=32x32:rate=5:duration=0.4"]
    subprocess.run(
        ["ffmpeg", "-v", "error", *src, "-metadata", "creation_time=1990-01-01T00:00:00Z", str(mp4)],
        check=True,
    )
    media = await _upload(authed, f"/places/{await _place(authed)}/media", mp4.read_bytes(), "video/mp4", "a.mp4")
    row = await _row(account, PlaceMedia, media["id"])
    assert row.taken_at is None
    assert row.filename_stored.endswith(".mp4")


@needs_ffmpeg
async def test_same_video_twice_in_same_table_is_rejected(authed: httpx.AsyncClient, data_dir: Path):  # noqa: F811
    await _upload(authed, f"/places/{await _place(authed)}/media", MOV, "video/quicktime", "a.mov")
    r = await authed.post(
        f"/places/{await _place(authed)}/media",
        files={"file": ("b.mov", MOV, "video/quicktime")},
    )
    assert r.status_code == 409, r.text
    assert len(_stored_files(data_dir)) == 1


@needs_ffmpeg
async def test_unreadable_video_is_rejected_and_nothing_is_stored(
    authed: httpx.AsyncClient,
    data_dir: Path,  # noqa: F811
):
    pid = await _place(authed)
    broken = b"\x00\x00\x00\x14ftypqt  " + b"\x00" * 64
    r = await authed.post(f"/places/{pid}/media", files={"file": ("a.mov", broken, "video/quicktime")})
    assert r.status_code == 400, r.text
    assert (await authed.get(f"/places/{pid}/media")).json() == []
    assert _stored_files(data_dir) == []


async def test_video_upload_without_ffmpeg_fails_clearly_and_stores_nothing(
    authed: httpx.AsyncClient,
    data_dir: Path,  # noqa: F811
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
):
    pid = await _place(authed)
    monkeypatch.setenv("PATH", str(tmp_path / "empty-bin"))
    r = await authed.post(f"/places/{pid}/media", files={"file": ("a.mov", MOV, "video/quicktime")})
    assert r.status_code == 503, r.text
    assert "ffmpeg" in r.json()["detail"]
    assert (await authed.get(f"/places/{pid}/media")).json() == []
    assert _stored_files(data_dir) == []
