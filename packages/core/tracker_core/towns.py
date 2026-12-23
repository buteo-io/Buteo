"""Offline Town and POI data from GeoNames (CC BY 4.0): build the databases, find the nearest Town or POI.

Each database is a small SQLite file in the data directory, built by ``manage import-towns``
or ``manage import-pois``. Lookups never fail: a missing or unreadable file means "none".
"""

from __future__ import annotations

import io
import logging
import math
import os
import shutil
import sqlite3
import tempfile
import urllib.request
import zipfile
from collections.abc import Iterable, Iterator
from contextlib import closing, contextmanager
from pathlib import Path
from typing import IO, NamedTuple

from tracker_core.internal.appctx.config import AppConfig

logger = logging.getLogger(__name__)

TOWNS_URL = "https://download.geonames.org/export/dump/cities500.zip"
POIS_URL = "https://download.geonames.org/export/dump/allCountries.zip"
RADIUS_KM = 15.0
POI_RADIUS_KM = 1.0
# GeoNames feature codes kept as POIs: https://www.geonames.org/export/codes.html
POI_CODES = frozenset(
    {
        "BCH", "BCHS",  # beach(es)
        "HSTS", "ANS", "RUIN", "CSTL", "PAL", "MNMT", "AMTH", "PYR", "PYRS",  # historic sites
        "FT", "BTL", "BDG", "BDGQ", "TOWR", "ARCH", "TMB", "BUR",  # bridges, forts, towers, tombs
        "CH", "MSTY", "CVNT", "MSQE", "SYG", "TMPL", "SHRN", "RLG",  # religious sites
        "MUS", "SQR", "PRK", "GDN", "ZOO",  # town sights
        "OBPT", "WTRF", "WTRFS", "PK", "VLC", "CAVE", "CAPE", "LTHSE",  # nature
    }
)  # fmt: skip
_KM_PER_DEG_LAT = 111.32
_EARTH_RADIUS_KM = 6371.0

_warned: set[str] = set()


class Town(NamedTuple):
    name: str
    tz: str  # IANA time zone


def towns_path() -> Path:
    return Path(AppConfig.data_dir or "/data") / "towns.db"


def pois_path() -> Path:
    return Path(AppConfig.data_dir or "/data") / "pois.db"


@contextmanager
def _open_lines(source: str, tmp_dir: Path) -> Iterator[IO[str]]:
    """Text lines of a GeoNames dump: a local path or URL, ``.zip`` or plain ``.txt``.

    A download goes to a temporary directory in ``tmp_dir`` and is deleted afterwards; a local file is kept.
    """
    # In the data directory: allCountries.zip (~400 MB) may not fit a small /tmp.
    with tempfile.TemporaryDirectory(dir=tmp_dir) as tmp:
        path = Path(source)
        if source.startswith(("https://", "http://")):
            path = Path(tmp) / "download"
            # timeout: a stalled download must not hang the import (and the deploy's migrate step)
            with urllib.request.urlopen(source, timeout=60) as r, open(path, "wb") as f:
                shutil.copyfileobj(r, f)
        if zipfile.is_zipfile(path):
            with zipfile.ZipFile(path) as z:
                member = next(n for n in z.namelist() if n.endswith(".txt"))
                with z.open(member) as f:
                    yield io.TextIOWrapper(f, encoding="utf-8")
        else:
            with open(path, encoding="utf-8") as f:
                yield f


def _town_rows(lines: IO[str]) -> Iterator[tuple[str, float, float, str]]:
    for line in lines:
        cols = line.rstrip("\n").split("\t")
        # Feature class P = populated places; PPLX = city districts ("Centro", not "Mérida").
        if cols[6] == "P" and cols[7] != "PPLX" and cols[17]:
            yield cols[1], float(cols[4]), float(cols[5]), cols[17]


def _poi_rows(lines: IO[str]) -> Iterator[tuple[str, float, float]]:
    for line in lines:
        cols = line.rstrip("\n").split("\t")
        if cols[7] in POI_CODES and cols[1]:
            yield cols[1], float(cols[4]), float(cols[5])


def _build(dest: Path, table: str, columns: str, rows: Iterable[tuple]) -> int:
    """Build ``table (columns)`` next to ``dest``, then swap it in. Returns the row count."""
    tmp = dest.with_name(dest.name + ".tmp")
    tmp.unlink(missing_ok=True)
    try:
        with closing(sqlite3.connect(tmp)) as conn:
            with conn:
                conn.execute(f"CREATE TABLE {table} ({columns})")
                marks = ", ".join("?" * len(columns.split(",")))
                conn.executemany(f"INSERT INTO {table} VALUES ({marks})", rows)
                conn.execute(f"CREATE INDEX {table}_lat_lon ON {table} (lat, lon)")
            count = conn.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
        if not count:
            raise ValueError(f"no {table} found")
        os.replace(tmp, dest)
    finally:
        tmp.unlink(missing_ok=True)
    return count


def import_towns(source: str = TOWNS_URL) -> int:
    """Build the Town database from ``source``; a failed import keeps the old one. Returns the count."""
    with _open_lines(source, towns_path().parent) as lines:
        cols = "name TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, tz TEXT NOT NULL"
        return _build(towns_path(), "towns", cols, _town_rows(lines))


def import_pois(source: str = POIS_URL) -> int:
    """Build the POI database from ``source`` (only ``POI_CODES``); a failed import keeps the old one."""
    with _open_lines(source, pois_path().parent) as lines:
        return _build(pois_path(), "pois", "name TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL", _poi_rows(lines))


def _distance_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 2 * _EARTH_RADIUS_KM * math.asin(math.sqrt(a))


def _nearest(path: Path, table: str, cols: str, lat: float, lon: float, radius_km: float) -> tuple | None:
    """``cols`` of the nearest row within ``radius_km``, or None (also when ``path`` is unusable)."""
    dlat = radius_km / _KM_PER_DEG_LAT
    dlon = dlat / max(math.cos(math.radians(lat)), 0.01)
    # shortcut: the box does not wrap at ±180° longitude, fine unless a trip crosses the antimeridian
    try:
        with closing(sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)) as conn:
            rows = conn.execute(
                f"SELECT lat, lon, {cols} FROM {table} WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?",
                (lat - dlat, lat + dlat, lon - dlon, lon + dlon),
            ).fetchall()
    except sqlite3.Error as exc:
        if table not in _warned:
            _warned.add(table)
            logger.warning(f"{table}_unavailable", extra={"path": str(path), "error": str(exc)})
        return None
    best = min(rows, key=lambda r: _distance_km(lat, lon, r[0], r[1]), default=None)
    return best[2:] if best and _distance_km(lat, lon, best[0], best[1]) <= radius_km else None


def nearest_town(lat: float, lon: float) -> Town | None:
    """Nearest Town within 15 km, or None (also when the Town database is missing or unreadable)."""
    row = _nearest(towns_path(), "towns", "name, tz", lat, lon, RADIUS_KM)
    return Town(*row) if row else None


def nearest_poi(lat: float, lon: float) -> str | None:
    """Name of the nearest POI within 1 km, or None (also when the POI database is missing or unreadable)."""
    if not pois_path().exists():  # optional data: no warning when it was never imported
        return None
    row = _nearest(pois_path(), "pois", "name", lat, lon, POI_RADIUS_KM)
    return row[0] if row else None
