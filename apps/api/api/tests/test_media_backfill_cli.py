"""``manage media-backfill``: legacy uploads are cleaned in place (ADR 0001).

Legacy rows are seeded straight into the tenant DB with their original file on
disk, as uploads stored them before cleaning existed.
"""

from __future__ import annotations

import asyncio
import hashlib
import shutil
from datetime import UTC, datetime
from pathlib import Path

import pytest
from api import media_utils
from click.testing import CliRunner
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from tracker_core.cli.manage import cli
from tracker_core.internal.appctx.config import AppConfig
from tracker_core.store.models import OvernightSpot, OvernightSpotMedia, Place, PlaceMedia, Trip
from tracker_core.store.tenant_db_manager import tenant_db_manager

from .conftest import Account
from .helpers import (
    M4A,
    MOV,
    STRUCTURAL_TAGS,
    _assert_clean_jpeg,
    _heic,
    _jpeg,
    _probe_tags,
    _provision_no_underscores,
    _purge_custom,
    needs_ffmpeg,
)

EXT = {"image/jpeg": "jpg", "image/heic": "heic", "video/quicktime": "mov", "audio/x-m4a": "m4a"}


@pytest.fixture
def account():
    """Tenant DB and uploads live in the test run's DATA_DIR, like the other CLI tests."""
    acc = asyncio.run(_provision_no_underscores("media-backfill@test.example"))
    yield acc
    for d in _owner_dirs(acc):
        shutil.rmtree(d)
    asyncio.run(_purge_custom(acc.tenant_id))


async def _seed(acc: Account, legacy: list[tuple[str, bytes, str]]) -> list[str]:
    """Store ``(kind, content, mime)`` as uncleaned legacy media; return media public ids."""
    ids = []
    await tenant_db_manager.clear_cache()  # engine was made on another event loop
    async with tenant_db_manager.get_tenant_session(acc.tenant_id) as s:
        trip = Trip(device_id=acc.device_id, name="t", started_at=datetime(2026, 1, 1, tzinfo=UTC))
        s.add(trip)
        await s.flush()
        for kind, content, mime in legacy:
            if kind == "place":
                owner = Place(user_id=acc.user_id, name="p", place_category="POI", lon=13.0, lat=52.0)
            else:
                owner = OvernightSpot(
                    user_id=acc.user_id, trip_id=trip.id, name="c", lon=13.0, lat=52.0, last_stay_at=trip.started_at
                )
            s.add(owner)
            await s.flush()
            stored = f"{hashlib.md5(content + owner.public_id.encode()).hexdigest()}.{EXT[mime]}"
            f = Path(AppConfig.data_dir) / "uploads" / str(acc.user_id) / owner.public_id / stored
            f.parent.mkdir(parents=True)
            f.write_bytes(content)
            fields = {
                "user_id": acc.user_id,
                "filename_original": "IMG_0001",
                "filename_stored": stored,
                "media_type": mime.split("/")[0],
                "mime_type": mime,
                "size_bytes": len(content),
            }
            m = (
                PlaceMedia(place_id=owner.id, **fields)
                if kind == "place"
                else OvernightSpotMedia(overnight_spot_id=owner.id, **fields)
            )
            s.add(m)
            await s.flush()
            ids.append(m.public_id)
        await s.commit()
    return ids


def _rows(acc: Account) -> dict[str, tuple[PlaceMedia | OvernightSpotMedia, Path]]:
    """Media rows by public id, with the path of their stored file."""

    async def _():
        await tenant_db_manager.clear_cache()
        out = {}
        async with tenant_db_manager.get_tenant_session(acc.tenant_id) as s:
            for model, owner_model, fk in (
                (PlaceMedia, Place, "place_id"),
                (OvernightSpotMedia, OvernightSpot, "overnight_spot_id"),
            ):
                for m, owner_pid in (
                    await s.execute(
                        select(model, owner_model.public_id).join(owner_model, owner_model.id == getattr(model, fk))
                    )
                ).all():
                    p = Path(AppConfig.data_dir) / "uploads" / str(acc.user_id) / owner_pid / m.filename_stored
                    out[m.public_id] = (m, p)
        return out

    return asyncio.run(_())


def _owner_dirs(acc: Account) -> set[Path]:
    return {p.parent for _, p in _rows(acc).values()}


def _uploaded_files(acc: Account) -> set[Path]:
    """Files in this tenant's owner folders (other tests' tenants share the user id)."""
    return {p for d in _owner_dirs(acc) for p in d.iterdir()}


def _backfill(acc: Account):
    asyncio.run(tenant_db_manager.clear_cache())
    result = CliRunner().invoke(cli, ["media-backfill", "--tenant", acc.tenant_id])
    assert result.exit_code == 0, result.output
    return result.output


@needs_ffmpeg
def test_legacy_media_is_cleaned_in_place_and_rerun_is_a_noop(account: Account):
    jpeg, heic, spot_jpeg = _jpeg(), _heic(), _jpeg(64, 64, lat=20.0, lon=-90.0)
    jpg_id, heic_id, mov_id, spot_id, m4a_id = asyncio.run(
        _seed(
            account,
            [
                ("place", jpeg, "image/jpeg"),
                ("place", heic, "image/heic"),
                ("place", MOV, "video/quicktime"),
                ("spot", spot_jpeg, "image/jpeg"),
                ("spot", M4A, "audio/x-m4a"),
            ],
        )
    )
    originals = _uploaded_files(account)

    out = _backfill(account)
    assert f"tenant {account.tenant_id}: 5 processed, 0 duplicate, 0 failed" in out

    rows = _rows(account)
    for media_id, original in ((jpg_id, jpeg), (heic_id, heic), (mov_id, MOV), (spot_id, spot_jpeg), (m4a_id, M4A)):
        row, stored = rows[media_id]
        assert row.sha256_original == hashlib.sha256(original).hexdigest()
        assert row.size_bytes == stored.stat().st_size
    assert not originals & _uploaded_files(account)  # replaced, not kept next to the cleaned file

    for media_id in (jpg_id, heic_id, spot_id):
        row, stored = rows[media_id]
        assert (row.mime_type, stored.suffix) == ("image/jpeg", ".jpg")
        _assert_clean_jpeg(stored.read_bytes())
    row, _ = rows[jpg_id]
    assert (row.lat, row.lon) == (pytest.approx(52.5, abs=1e-4), pytest.approx(13.4, abs=1e-4))
    assert row.taken_at.replace(tzinfo=UTC) == datetime(2026, 1, 14, 13, 30, tzinfo=UTC)
    assert _assert_clean_jpeg(rows[jpg_id][1].read_bytes()).size == (1920, 2560)  # upright, downscaled
    assert rows[heic_id][0].lat == pytest.approx(52.5, abs=1e-4)
    assert rows[spot_id][0].lon == pytest.approx(-90.0, abs=1e-4)

    row, stored = rows[mov_id]
    assert (row.mime_type, stored.suffix) == ("video/quicktime", ".mov")
    assert (row.lat, row.lon) == (pytest.approx(52.5), pytest.approx(13.4))
    assert _probe_tags(stored) <= STRUCTURAL_TAGS

    row, stored = rows[m4a_id]
    assert (row.mime_type, stored.suffix) == ("audio/x-m4a", ".m4a")
    assert row.lat == pytest.approx(52.5)
    assert _probe_tags(stored) <= STRUCTURAL_TAGS

    files = {p: p.read_bytes() for p in _uploaded_files(account)}
    assert f"tenant {account.tenant_id}: 0 processed, 0 duplicate, 0 failed" in _backfill(account)
    assert {p: p.read_bytes() for p in _uploaded_files(account)} == files
    assert {k: (r.sha256_original, r.filename_stored) for k, (r, _) in _rows(account).items()} == {
        k: (r.sha256_original, r.filename_stored) for k, (r, _) in rows.items()
    }


def test_duplicate_legacy_file_keeps_null_hash_and_is_reported(account: Account):
    jpeg = _jpeg(64, 64)
    first, second = asyncio.run(_seed(account, [("place", jpeg, "image/jpeg"), ("place", jpeg, "image/jpeg")]))

    out = _backfill(account)
    assert f"duplicate {second}" in out
    assert "1 processed, 1 duplicate, 0 failed" in out
    rows = _rows(account)
    assert rows[first][0].sha256_original == hashlib.sha256(jpeg).hexdigest()
    assert rows[second][0].sha256_original is None
    assert rows[second][0].lat == pytest.approx(52.5, abs=1e-4)
    _assert_clean_jpeg(rows[second][1].read_bytes())  # cleaned all the same: no leak through the duplicate

    files = {p: p.read_bytes() for p in _uploaded_files(account)}
    out = _backfill(account)
    assert "0 processed, 1 duplicate, 0 failed" in out
    assert {p: p.read_bytes() for p in _uploaded_files(account)} == files
    assert _rows(account)[second][0].sha256_original is None

    async def delete_first():
        async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
            await s.execute(delete(PlaceMedia).where(PlaceMedia.public_id == first))
            await s.commit()

    asyncio.run(delete_first())
    files = {p: p.read_bytes() for p in _uploaded_files(account)}
    assert "0 processed, 1 duplicate, 0 failed" in _backfill(account)  # not re-cleaned without its twin
    row, _ = _rows(account)[second]
    assert row.sha256_original is None
    assert row.lat == pytest.approx(52.5, abs=1e-4)
    assert {p: p.read_bytes() for p in _uploaded_files(account)} == files


def test_failed_replace_keeps_the_original_file_and_row(account: Account, monkeypatch):
    jpeg = _jpeg(64, 64)
    (media_id,) = asyncio.run(_seed(account, [("place", jpeg, "image/jpeg")]))
    (before,) = _uploaded_files(account)

    async def broken_commit(self):
        raise OSError("disk gone")

    with monkeypatch.context() as m:
        m.setattr(AsyncSession, "commit", broken_commit)
        out = _backfill(account)

    assert f"failed {media_id}" in out
    assert "0 processed, 0 duplicate, 1 failed" in out
    assert _uploaded_files(account) == {before}
    assert before.read_bytes() == jpeg
    row, stored = _rows(account)[media_id]
    assert (row.sha256_original, stored) == (None, before)


def test_unreadable_legacy_file_is_reported_and_left_alone(account: Account):
    broken = b"\xff\xd8\xff" + b"\x00" * 64
    (media_id,) = asyncio.run(_seed(account, [("place", broken, "image/jpeg")]))
    out = _backfill(account)
    assert f"failed {media_id}" in out
    assert "0 processed, 0 duplicate, 1 failed" in out
    (row, stored) = _rows(account)[media_id]
    assert row.sha256_original is None
    assert stored.read_bytes() == broken


def test_backfill_removes_the_legacy_thumbnail(account: Account):
    (media_id,) = asyncio.run(_seed(account, [("place", _jpeg(64, 64), "image/jpeg")]))
    stale = media_utils.thumb_path(_rows(account)[media_id][1])
    stale.write_bytes(b"thumb made before backfill")
    _backfill(account)
    assert not stale.exists()
