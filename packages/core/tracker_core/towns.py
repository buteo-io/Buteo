"""Offline Town data from GeoNames (CC BY 4.0): build the database, find the nearest Town.

The Town database is a small SQLite file in the data directory, built by
``manage import-towns``. Lookups never fail: a missing or unreadable file means "no Town".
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
from collections.abc import Iterator
from contextlib import closing, contextmanager
from pathlib import Path
from typing import IO, NamedTuple

from tracker_core.internal.appctx.config import AppConfig

logger = logging.getLogger(__name__)

TOWNS_URL = "https://download.geonames.org/export/dump/cities500.zip"
RADIUS_KM = 15.0
_KM_PER_DEG_LAT = 111.32
_EARTH_RADIUS_KM = 6371.0

_warned = False


class Town(NamedTuple):
    name: str
    tz: str  # IANA time zone


def towns_path() -> Path:
    return Path(AppConfig.data_dir or "/data") / "towns.db"


@contextmanager
def _open_lines(source: str) -> Iterator[IO[str]]:
    """Text lines of a GeoNames dump: a local path or URL, ``.zip`` or plain ``.txt``."""
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(source)
        if source.startswith(("https://", "http://")):
            path = Path(tmp) / "download"
            # timeout: a stalled download must not hang the deploy's migrate step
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


def _rows(lines: IO[str]) -> Iterator[tuple[str, float, float, str]]:
    for line in lines:
        cols = line.rstrip("\n").split("\t")
        # Feature class P = populated places; PPLX = city districts ("Centro", not "Mérida").
        if cols[6] == "P" and cols[7] != "PPLX" and cols[17]:
            yield cols[1], float(cols[4]), float(cols[5]), cols[17]


def import_towns(source: str = TOWNS_URL) -> int:
    """Build the Town database from ``source`` next to the old one, then swap it in. Returns the count."""
    dest = towns_path()
    tmp = dest.with_name(dest.name + ".tmp")
    tmp.unlink(missing_ok=True)
    try:
        with _open_lines(source) as lines, closing(sqlite3.connect(tmp)) as conn:
            with conn:
                conn.execute(
                    "CREATE TABLE towns (name TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, tz TEXT NOT NULL)"
                )
                conn.executemany("INSERT INTO towns VALUES (?, ?, ?, ?)", _rows(lines))
                conn.execute("CREATE INDEX towns_lat_lon ON towns (lat, lon)")
            count = conn.execute("SELECT count(*) FROM towns").fetchone()[0]
        if not count:
            raise ValueError(f"no towns found in {source}")
        os.replace(tmp, dest)
    finally:
        tmp.unlink(missing_ok=True)
    return count


def _distance_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 2 * _EARTH_RADIUS_KM * math.asin(math.sqrt(a))


def nearest_town(lat: float, lon: float) -> Town | None:
    """Nearest Town within 15 km, or None (also when the Town database is missing or unreadable)."""
    global _warned
    dlat = RADIUS_KM / _KM_PER_DEG_LAT
    dlon = dlat / max(math.cos(math.radians(lat)), 0.01)
    # shortcut: the box does not wrap at ±180° longitude, fine unless a trip crosses the antimeridian
    try:
        with closing(sqlite3.connect(f"{towns_path().resolve().as_uri()}?mode=ro", uri=True)) as conn:
            rows = conn.execute(
                "SELECT name, lat, lon, tz FROM towns WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?",
                (lat - dlat, lat + dlat, lon - dlon, lon + dlon),
            ).fetchall()
    except sqlite3.Error as exc:
        if not _warned:
            _warned = True
            logger.warning("towns_unavailable", extra={"path": str(towns_path()), "error": str(exc)})
        return None
    dist, name, tz = min(
        ((_distance_km(lat, lon, tlat, tlon), name, tz) for name, tlat, tlon, tz in rows), default=(math.inf, "", "")
    )
    return Town(name, tz) if dist <= RADIUS_KM else None
