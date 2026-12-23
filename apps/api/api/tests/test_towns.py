"""Offline Town data: ``manage import-towns``, ``manage import-pois`` and the Town time zone for Capture time.

The fixture is a four-line excerpt in GeoNames ``cities500`` format: Cancún, Centro (a
``PPLX`` district) and Mérida are kept; a lake is dropped. The ``allCountries`` excerpt
has a beach (kept), a lake and a populated place (both dropped).
"""

from __future__ import annotations

import sqlite3
import zipfile
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
from click.testing import CliRunner
from tracker_core.cli.manage import cli
from tracker_core.internal.appctx.config import AppConfig
from tracker_core.store.models import PlaceMedia

from .conftest import Account
from .test_media_cleaning import _jpeg, _place, _row, _upload
from .test_public_share_media import _provision_no_underscores, _purge_custom

FIXTURE = Path(__file__).parent / "fixtures" / "cities500-sample.txt"
POIS_FIXTURE = Path(__file__).parent / "fixtures" / "allCountries-sample.txt"


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    d = tmp_path / "data"
    d.mkdir()
    monkeypatch.setattr(AppConfig, "data_dir", str(d))
    return d


def _import(source: Path) -> None:
    result = CliRunner().invoke(cli, ["import-towns", "--source", str(source)])
    assert result.exit_code == 0, result.output


def _towns(conn: sqlite3.Connection) -> set[tuple[str, str]]:
    return set(conn.execute("SELECT name, tz FROM towns"))


def test_import_keeps_populated_places_with_time_zone_and_replaces_atomically(data_dir, tmp_path):
    archive = tmp_path / "cities500.zip"
    with zipfile.ZipFile(archive, "w") as z:
        z.write(FIXTURE, "cities500.txt")
    _import(archive)

    db = data_dir / "towns.db"
    old = sqlite3.connect(db)
    assert _towns(old) == {("Cancún", "America/Cancun"), ("Centro", "America/Merida"), ("Mérida", "America/Merida")}

    only_merida = tmp_path / "merida.txt"
    only_merida.write_text(FIXTURE.read_text().splitlines(keepends=True)[3])
    _import(only_merida)

    assert _towns(sqlite3.connect(db)) == {("Mérida", "America/Merida")}
    assert len(_towns(old)) == 3  # swapped in as a new file, not rewritten under a reader
    assert [p.name for p in data_dir.iterdir()] == ["towns.db"]


def test_failed_import_keeps_the_old_town_database(data_dir, tmp_path):
    _import(FIXTURE)
    result = CliRunner().invoke(cli, ["import-towns", "--source", str(tmp_path / "missing.zip")])
    assert result.exit_code != 0
    assert len(_towns(sqlite3.connect(data_dir / "towns.db"))) == 3
    assert [p.name for p in data_dir.iterdir()] == ["towns.db"]


def test_import_pois_keeps_only_poi_feature_codes(data_dir, tmp_path):
    archive = tmp_path / "allCountries.zip"
    with zipfile.ZipFile(archive, "w") as z:
        z.write(POIS_FIXTURE, "allCountries.txt")
    result = CliRunner().invoke(cli, ["import-pois", "--source", str(archive)])
    assert result.exit_code == 0, result.output

    # The beach stays; the lake and the populated place are dropped.
    assert list(sqlite3.connect(data_dir / "pois.db").execute("SELECT name FROM pois")) == [("Playa Gaviota Azul",)]
    assert archive.exists()  # a local source is the user's file, only downloads are deleted
    assert [p.name for p in data_dir.iterdir()] == ["pois.db"]


@pytest.fixture
async def account() -> AsyncIterator[Account]:
    acc = await _provision_no_underscores("towns@test.example")
    try:
        yield acc
    finally:
        await _purge_custom(acc.tenant_id)


async def _taken_at(authed: httpx.AsyncClient, account: Account, lat: float, lon: float) -> datetime:
    jpeg = _jpeg(64, 64, lat=lat, lon=lon, date_time_original="2026:01:14 12:00:00", offset_time_original=None)
    media = await _upload(authed, f"/places/{await _place(authed)}/media", jpeg, "image/jpeg")
    return (await _row(account, PlaceMedia, media["id"])).taken_at.replace(tzinfo=UTC)


@pytest.mark.asyncio
async def test_photo_without_offset_uses_nearest_town_time_zone(authed: httpx.AsyncClient, account: Account, data_dir):
    _import(FIXTURE)
    # Exact spot of the Centro district (UTC-6, same zone as Mérida).
    assert await _taken_at(authed, account, 21.16, -86.85) == datetime(2026, 1, 14, 18, 0, tzinfo=UTC)
    # No Town within 15 km: lon -86 -> UTC-5:44.
    assert await _taken_at(authed, account, 21.16, -86.0) == datetime(2026, 1, 14, 17, 44, tzinfo=UTC)


@pytest.mark.asyncio
async def test_unreadable_town_database_falls_back_to_longitude(authed: httpx.AsyncClient, account: Account, data_dir):
    (data_dir / "towns.db").write_bytes(b"not a database")
    assert await _taken_at(authed, account, 21.16, -86.85) == datetime(2026, 1, 14, 17, 47, 24, tzinfo=UTC)
