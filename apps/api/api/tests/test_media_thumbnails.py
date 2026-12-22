"""Image thumbnails: made lazily on first request, then served from disk; owner and share routes."""

from __future__ import annotations

import io
from collections.abc import AsyncIterator

import httpx
import pytest
from api import media_clean
from PIL import Image
from tracker_core.internal.appctx.config import AppConfig
from tracker_core.store.models import PlaceMedia

from .conftest import Account
from .test_media_cleaning import _assert_clean_jpeg, _jpeg, _place, _row, _spot, _upload
from .test_media_store import OGG
from .test_public_share_media import _provision_no_underscores, _purge_custom

pytestmark = pytest.mark.asyncio


@pytest.fixture
async def account() -> AsyncIterator[Account]:
    """No underscores in tenant_id: required for share-token routing."""
    acc = await _provision_no_underscores("media-thumbs@test.example")
    try:
        yield acc
    finally:
        await _purge_custom(acc.tenant_id)


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(AppConfig, "data_dir", str(tmp_path))
    return tmp_path


def _thumbs(root):
    return list((root / "uploads").rglob("*.thumb.jpg"))


async def test_owner_thumb_is_made_once_then_served_from_disk(authed: httpx.AsyncClient, data_dir, monkeypatch):
    media = await _upload(authed, f"/places/{await _place(authed)}/media", _jpeg(), "image/jpeg")
    full = await authed.get(f"/media/{media['id']}/serve")

    r = await authed.get(f"/media/{media['id']}/thumb")
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "image/jpeg"
    thumb = _assert_clean_jpeg(r.content)
    assert max(thumb.size) == 256
    assert len(r.content) < len(full.content)
    assert len(_thumbs(data_dir)) == 1

    def boom(_src):
        raise AssertionError("thumbnail regenerated")

    monkeypatch.setattr(media_clean, "make_thumbnail", boom)
    again = await authed.get(f"/media/{media['id']}/thumb")
    assert again.status_code == 200
    assert again.content == r.content


async def test_small_image_thumb_is_not_upscaled(authed: httpx.AsyncClient, data_dir):
    media = await _upload(
        authed, f"/places/{await _place(authed)}/media", _jpeg(100, 50, orientation=None), "image/jpeg"
    )
    r = await authed.get(f"/media/{media['id']}/thumb")
    assert r.status_code == 200
    assert Image.open(io.BytesIO(r.content)).size == (100, 50)


async def test_owner_thumb_enforces_ownership(authed: httpx.AsyncClient, other_authed: httpx.AsyncClient, data_dir):
    media = await _upload(authed, f"/places/{await _place(authed)}/media", _jpeg(64, 64), "image/jpeg")
    assert (await other_authed.get(f"/media/{media['id']}/thumb")).status_code == 404
    assert _thumbs(data_dir) == []


async def test_non_image_has_no_thumb(authed: httpx.AsyncClient, account: Account, data_dir):
    # Overnight spot: the Place media CHECK constraint in migration 0001 has no 'audio'.
    _, spot_id = await _spot(authed, account)
    media = await _upload(authed, f"/overnight-spots/{spot_id}/media", OGG, "audio/ogg", "a.ogg")
    assert (await authed.get(f"/media/{media['id']}/thumb")).status_code == 404
    assert _thumbs(data_dir) == []


async def test_deleting_media_removes_its_thumb(authed: httpx.AsyncClient, data_dir):
    pid = await _place(authed)
    media = await _upload(authed, f"/places/{pid}/media", _jpeg(64, 64), "image/jpeg")
    assert (await authed.get(f"/media/{media['id']}/thumb")).status_code == 200
    assert len(_thumbs(data_dir)) == 1

    r = await authed.delete(f"/places/{pid}/media/{media['id']}")
    assert r.status_code in (200, 204), r.text
    assert _thumbs(data_dir) == []


async def test_share_thumb_respects_visibility_and_hides_filename(
    authed: httpx.AsyncClient,
    client: httpx.AsyncClient,
    account: Account,
    data_dir,
):
    trip_id, spot_id = await _spot(authed, account)
    shown = await _upload(
        authed, f"/overnight-spots/{spot_id}/media", _jpeg(800, 600), "image/jpeg", "super-secret-filename.jpg"
    )
    hidden = await _upload(authed, f"/places/{await _place(authed)}/media", _jpeg(64, 64), "image/jpeg")
    r = await authed.post(
        "/share-links",
        json={"trip_id": trip_id, "name": "Thumbs", "delay_hours": 0, "overnight_spot_ids": [spot_id]},
    )
    assert r.status_code == 201, r.text
    token = r.json()["token"]

    served = await client.get(f"/share/{token}/media/{shown['id']}/thumb")
    assert served.status_code == 200, served.text
    assert "super-secret-filename" not in str(served.headers)
    assert max(_assert_clean_jpeg(served.content).size) == 256
    assert served.content == (await authed.get(f"/media/{shown['id']}/thumb")).content

    assert (await client.get(f"/share/{token}/media/{hidden['id']}/thumb")).status_code == 404
    assert (await client.get(f"/share/not-a-token/media/{shown['id']}/thumb")).status_code == 404


async def test_thumb_of_missing_original_is_404(authed: httpx.AsyncClient, account: Account, data_dir):
    media = await _upload(authed, f"/places/{await _place(authed)}/media", _jpeg(64, 64), "image/jpeg")
    row = await _row(account, PlaceMedia, media["id"])
    next((data_dir / "uploads").rglob(row.filename_stored)).unlink()
    assert (await authed.get(f"/media/{media['id']}/thumb")).status_code == 404


async def test_thumb_made_while_media_is_deleted_is_not_left_behind(authed: httpx.AsyncClient, data_dir, monkeypatch):
    media = await _upload(authed, f"/places/{await _place(authed)}/media", _jpeg(64, 64), "image/jpeg")
    make = media_clean.make_thumbnail

    def make_then_delete(src):
        data = make(src)
        src.unlink()  # the delete request wins the race
        return data

    monkeypatch.setattr(media_clean, "make_thumbnail", make_then_delete)
    assert (await authed.get(f"/media/{media['id']}/thumb")).status_code == 404
    assert _thumbs(data_dir) == []
