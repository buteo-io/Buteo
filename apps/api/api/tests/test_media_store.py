"""MediaStore (api.media_utils): validation, path safety, delete-after-commit."""

from __future__ import annotations

import io
import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import httpx
import pytest
from api import media_utils
from fastapi import HTTPException, UploadFile
from PIL import Image
from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session
from starlette.datastructures import Headers
from tracker_core.internal.appctx.config import AppConfig
from tracker_core.store.models import (
    OvernightSpot,
    OvernightSpotMedia,
    PlaceMedia,
    Trip,
)
from tracker_core.store.tenant_db_manager import tenant_db_manager

from .conftest import Account, place_media
from .helpers import M4A, needs_ffmpeg

pytestmark = pytest.mark.asyncio

_buf = io.BytesIO()
Image.new("RGB", (1, 1)).save(_buf, format="PNG")
PNG = _buf.getvalue()


def _upload(content: bytes, mime: str, name: str = "x.png") -> UploadFile:
    return UploadFile(
        io.BytesIO(content),
        filename=name,
        headers=Headers({"content-type": mime}),
    )


def _owner(user_id: int = 1) -> SimpleNamespace:
    return SimpleNamespace(user_id=user_id, public_id=f"plc{uuid.uuid4()}")


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(AppConfig, "data_dir", str(tmp_path))
    return tmp_path


@needs_ffmpeg
async def test_save_writes_file_and_returns_row_fields(data_dir):
    owner = _owner()
    fields = await media_utils.save(owner, _upload(M4A, "audio/x-m4a", "x.m4a"))
    assert fields["media_type"] == "audio"
    assert fields["mime_type"] == "audio/x-m4a"
    assert fields["filename_original"] == "x.m4a"
    assert fields["filename_stored"].endswith(".m4a")
    m = SimpleNamespace(**fields)
    path = media_utils.path(owner, m)
    assert path == data_dir.resolve() / "uploads" / "1" / owner.public_id / m.filename_stored
    assert fields["size_bytes"] == path.stat().st_size


async def test_save_rejects_bad_mime(data_dir):
    with pytest.raises(HTTPException) as exc:
        await media_utils.save(_owner(), _upload(b"hello", "text/plain"))
    assert (exc.value.status_code, exc.value.detail) == (400, "file type not allowed")
    assert not (data_dir / "uploads").exists()


async def test_save_rejects_magic_mismatch(data_dir):
    with pytest.raises(HTTPException) as exc:
        await media_utils.save(_owner(), _upload(b"not a png at all", "image/png"))
    assert exc.value.status_code == 400
    assert not (data_dir / "uploads").exists()  # no empty owner folder left


async def test_save_rejects_oversize(data_dir, monkeypatch):
    monkeypatch.setattr(AppConfig, "max_image_size_mb", 1)
    big = PNG + b"\x00" * (1024 * 1024)
    with pytest.raises(HTTPException) as exc:
        await media_utils.save(_owner(), _upload(big, "image/png"))
    assert exc.value.status_code == 413
    assert list((data_dir / "uploads").glob("*/*")) == []  # no partial file, no empty owner folder


async def test_save_rejects_oversize_audio(data_dir, monkeypatch):
    monkeypatch.setattr(AppConfig, "max_audio_size_mb", 1)
    with pytest.raises(HTTPException) as exc:
        await media_utils.save(_owner(), _upload(M4A + b"\x00" * (1024 * 1024), "audio/x-m4a", "x.m4a"))
    assert exc.value.status_code == 413
    assert list((data_dir / "uploads").glob("*/*")) == []


@pytest.mark.parametrize("bad", ["../../etc/passwd", "../other/file.png", "/etc/passwd", ""])
async def test_path_rejects_traversal(data_dir, bad):
    with pytest.raises(media_utils.MediaPathError):
        media_utils.path(_owner(), SimpleNamespace(filename_stored=bad))


async def test_path_rejects_traversal_in_owner_ids(data_dir):
    owner = SimpleNamespace(user_id="..", public_id="..")
    with pytest.raises(media_utils.MediaPathError):
        media_utils.path(owner, SimpleNamespace(filename_stored="x.png"))


async def test_delete_and_purge_ignore_traversal(data_dir):
    victim = data_dir / "victim.txt"
    victim.write_text("keep")
    owner = _owner()
    media_utils.delete(owner, SimpleNamespace(filename_stored="../../../victim.txt", public_id="m"))
    media_utils.purge(SimpleNamespace(user_id="..", public_id=".."))
    assert victim.exists()


async def test_delete_and_purge_remove_files(data_dir):
    owner = _owner()
    m = SimpleNamespace(**await media_utils.save(owner, _upload(PNG, "image/png")), public_id="m")
    path = media_utils.path(owner, m)
    media_utils.delete(owner, m)
    assert not path.exists()
    media_utils.delete(owner, m)  # already gone: no error
    media_utils.purge(owner)
    assert not path.parent.exists()


# --- delete-after-commit ordering through the routers ---------------------


def _fail_commits(monkeypatch):
    async def boom(self):
        raise RuntimeError("commit failed")

    monkeypatch.setattr(AsyncSession, "commit", boom)


def _files(root):
    return [p for p in (root / "uploads").rglob("*") if p.is_file()]


async def _place_with_media(authed: httpx.AsyncClient) -> tuple[str, str]:
    r = await authed.post(
        "/places",
        json={"name": "Lake", "lon": 13.0, "lat": 52.0, "place_category": "POI"},
    )
    pid = r.json()["id"]
    r = await authed.post(f"/places/{pid}/media", files={"file": ("a.png", PNG, "image/png")})
    assert r.status_code == 200, r.text
    return pid, r.json()["id"]


async def test_media_delete_keeps_file_when_commit_fails(authed, data_dir, monkeypatch):
    pid, mid = await _place_with_media(authed)
    assert len(_files(data_dir)) == 1
    _fail_commits(monkeypatch)
    with pytest.raises(RuntimeError):
        await authed.delete(f"/places/{pid}/media/{mid}")
    assert len(_files(data_dir)) == 1
    monkeypatch.undo()
    monkeypatch.setattr(AppConfig, "data_dir", str(data_dir))
    assert (await authed.get(f"/media/{mid}/serve")).status_code == 200


@pytest.fixture
def fail_flush():
    def boom(session, flush_context):
        raise RuntimeError("flush failed")

    event.listen(Session, "after_flush", boom)
    yield
    event.remove(Session, "after_flush", boom)


@pytest.mark.parametrize("kind", ["place", "spot"])
async def test_media_upload_removes_file_when_commit_fails(authed, account, data_dir, request, kind):
    if kind == "place":
        r = await authed.post(
            "/places",
            json={"name": "Lake", "lon": 13.0, "lat": 52.0, "place_category": "POI"},
        )
        url = f"/places/{r.json()['id']}/media"
    else:
        url = f"/overnight-spots/{(await _spot(authed, account))[1]}/media"
    request.getfixturevalue("fail_flush")  # real flush failure: rollback expires the owner
    with pytest.raises(RuntimeError):
        await authed.post(url, files={"file": ("a.png", PNG, "image/png")})
    assert list((data_dir / "uploads").glob("*/*")) == []  # no file, no empty owner folder


async def test_place_delete_keeps_files_when_commit_fails(authed, data_dir, monkeypatch):
    pid, _ = await _place_with_media(authed)
    _fail_commits(monkeypatch)
    with pytest.raises(RuntimeError):
        await authed.delete(f"/places/{pid}")
    assert len(_files(data_dir)) == 1


async def test_spot_media_and_trip_delete_keep_files_when_commit_fails(
    authed: httpx.AsyncClient,
    account: Account,
    data_dir,
    monkeypatch,
):
    trip_id, spot_id = await _spot(authed, account)
    r = await authed.post(
        f"/overnight-spots/{spot_id}/media",
        files={"file": ("a.png", PNG, "image/png")},
    )
    assert r.status_code == 200, r.text

    mid = r.json()["id"]

    _fail_commits(monkeypatch)
    with pytest.raises(RuntimeError):
        await authed.delete(f"/overnight-spots/{spot_id}/media/{mid}")
    with pytest.raises(RuntimeError):
        await authed.delete(f"/trips/{trip_id}")
    assert len(_files(data_dir)) == 1


def _fake_free_mb(monkeypatch, free_mb: int) -> None:
    usage = media_utils.shutil.disk_usage("/")
    fake = usage._replace(free=free_mb * 1024 * 1024)
    monkeypatch.setattr(media_utils.shutil, "disk_usage", lambda _p: fake)


@pytest.mark.parametrize("kind", ["place", "spot"])
async def test_media_upload_refused_when_disk_low(authed, account, data_dir, monkeypatch, kind):
    if kind == "place":
        r = await authed.post(
            "/places",
            json={"name": "Lake", "lon": 13.0, "lat": 52.0, "place_category": "POI"},
        )
        url = f"/places/{r.json()['id']}/media"
    else:
        url = f"/overnight-spots/{(await _spot(authed, account))[1]}/media"
    _fake_free_mb(monkeypatch, 2048)  # default minimum; any upload would drop below it
    r = await authed.post(url, files={"file": ("a.png", PNG, "image/png")})
    assert r.status_code == 507
    assert "disk" in r.json()["detail"]
    assert not (data_dir / "uploads").exists()
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        for model in (PlaceMedia, OvernightSpotMedia):
            assert (await s.execute(select(model))).first() is None


async def test_media_upload_accepted_with_enough_disk(authed, data_dir, monkeypatch):
    monkeypatch.setattr(AppConfig, "min_free_disk_mb", 10)
    _fake_free_mb(monkeypatch, 11)
    pid, mid = await _place_with_media(authed)
    assert [m["id"] for m in await place_media(authed, pid)] == [mid]


async def _spot(authed: httpx.AsyncClient, account: Account) -> tuple[str, str]:
    start = datetime.now(UTC) - timedelta(days=3)
    r = await authed.post(
        "/trips",
        json={
            "device_id": str(account.device_pid),
            "name": "t",
            "started_at": start.isoformat(),
            "ended_at": (start + timedelta(hours=5)).isoformat(),
        },
    )
    trip_id = r.json()["id"]
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        trip = (await s.execute(select(Trip).where(Trip.public_id == trip_id))).scalar_one()
        spot = OvernightSpot(
            user_id=account.user_id,
            trip_id=trip.id,
            name="s",
            lon=13.0,
            lat=52.0,
            nights_count=1,
            last_stay_at=start,
        )
        s.add(spot)
        await s.commit()
        spot_id = spot.public_id
    return trip_id, spot_id
