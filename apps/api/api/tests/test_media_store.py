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
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.datastructures import Headers
from tracker_core.internal.appctx.config import AppConfig
from tracker_core.store.models import OvernightSpot, Trip
from tracker_core.store.tenant_db_manager import tenant_db_manager

from .conftest import Account

pytestmark = pytest.mark.asyncio

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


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


async def test_save_writes_file_and_returns_row_fields(data_dir):
    owner = _owner()
    fields = await media_utils.save(owner, _upload(PNG, "image/png"))
    assert fields["media_type"] == "image"
    assert fields["mime_type"] == "image/png"
    assert fields["filename_original"] == "x.png"
    assert fields["filename_stored"].endswith(".png")
    assert fields["size_bytes"] == len(PNG)
    m = SimpleNamespace(**fields)
    path = media_utils.path(owner, m)
    assert path == data_dir.resolve() / "uploads" / "1" / owner.public_id / m.filename_stored
    assert path.read_bytes() == PNG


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
    assert not [p for p in (data_dir / "uploads").rglob("*") if p.is_file()]  # no partial file left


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


async def test_media_upload_removes_file_when_commit_fails(authed, data_dir, monkeypatch):
    r = await authed.post(
        "/places",
        json={"name": "Lake", "lon": 13.0, "lat": 52.0, "place_category": "POI"},
    )
    pid = r.json()["id"]
    _fail_commits(monkeypatch)
    with pytest.raises(RuntimeError):
        await authed.post(f"/places/{pid}/media", files={"file": ("a.png", PNG, "image/png")})
    assert _files(data_dir) == []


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
