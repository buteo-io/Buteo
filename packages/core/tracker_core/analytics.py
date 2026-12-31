"""Pure-function analytics over a list of positions.

Inputs are ordered chronologically. We avoid SQL geometry math so the same
helpers can be used in tests and the API. Distances use haversine.
"""

from __future__ import annotations

from collections.abc import Generator, Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime
from math import asin, cos, radians, sin, sqrt

from tracker_core.store.models import Position
from tracker_core.timeutil import as_utc, nights_spanned

EARTH_KM = 6371.0088


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance between two lat/lon pairs, in kilometers."""
    rlat1, rlat2 = radians(lat1), radians(lat2)
    dlat = rlat2 - rlat1
    dlon = radians(lon2 - lon1)
    h = sin(dlat / 2) ** 2 + cos(rlat1) * cos(rlat2) * sin(dlon / 2) ** 2
    return 2 * EARTH_KM * asin(sqrt(h))


@dataclass
class OvernightStop:
    """A ≥ :data:`OVERNIGHT_MIN_S` stationary window spanning ~local 02:00."""

    started_at: datetime
    ended_at: datetime
    lon: float
    lat: float
    duration_s: int


# --- detection -------------------------------------------------------------

# A "stop" is a window of >= STOP_MIN_S where positions stay within a radius.
OVERNIGHT_RADIUS_M = 250.0  # GPS drifts over a whole night
STOP_MIN_S = 8 * 60
OVERNIGHT_MIN_S = 4 * 3600  # 4h sitting still anywhere counts as overnight stop


def _segment_stops(positions: Sequence[Position], radius_m: float) -> list[tuple[int, int]]:
    """Return (start_idx, end_idx_inclusive) for stationary windows."""
    if len(positions) < 2:
        return []
    out: list[tuple[int, int]] = []
    i = 0
    n = len(positions)
    while i < n:
        j = i
        # extend while within radius of pivot
        while j + 1 < n:
            d_m = haversine_km(positions[i].lat, positions[i].lon, positions[j + 1].lat, positions[j + 1].lon) * 1000
            if d_m > radius_m:
                break
            j += 1
        dur = (positions[j].time_id - positions[i].time_id).total_seconds()
        if dur >= STOP_MIN_S and j > i:
            out.append((i, j))
            i = j + 1
        else:
            i += 1
    return out


def detect_overnights(positions: Sequence[Position]) -> list[OvernightStop]:
    """Detect overnight stops in ``positions``.

    A stop window of >= :data:`OVERNIGHT_MIN_S` whose interval includes any
    local 02:00 counts as overnight. We approximate "local" via a longitude
    offset (1h per 15°) so we don't depend on a per-user timezone lookup.
    """
    stops = _segment_stops(positions, OVERNIGHT_RADIUS_M)
    out: list[OvernightStop] = []
    for s, e in stops:
        a, b = positions[s], positions[e]
        dur = (b.time_id - a.time_id).total_seconds()
        if dur < OVERNIGHT_MIN_S:
            continue
        if nights_spanned(a.time_id, b.time_id, (a.lon + b.lon) / 2):
            mid_lat = sum(p.lat for p in positions[s : e + 1]) / (e - s + 1)
            mid_lon = sum(p.lon for p in positions[s : e + 1]) / (e - s + 1)
            out.append(
                OvernightStop(
                    started_at=a.time_id,
                    ended_at=b.time_id,
                    lon=mid_lon,
                    lat=mid_lat,
                    duration_s=int(dur),
                ),
            )
    return out


# --- trip totals and track simplification -----------------------------------


STAY_RADIUS_M = 30.0  # GPS jitter while standing still; smaller moves don't add distance


class TrackTotals:
    """Distance, moving time and top speed over positions fed one by one in time order.

    Constant memory, so a Trip can be read in chunks. ``GET /trips/{id}/stats`` and
    the stored Trip summary both use it, so their numbers match exactly.

    Distance is measured between anchors: a position counts once it is more than
    :data:`STAY_RADIUS_M` from the last anchor and then becomes the anchor, so
    consecutive fixes around one spot add nothing.
    shortcut: undercounts up to 30 m at a trip's end and tight curves at walking pace; upgrade to
    stop-window detection if walking distances matter.
    """

    def __init__(self) -> None:
        self.distance_km = 0.0
        self.moving_s = 0
        self.max_speed_kmh = 0.0
        self._prev = None
        self._anchor = None

    def add(self, p: Position) -> None:
        """Add the next position (anything with ``lat``, ``lon``, ``speed``, ``time_id``)."""
        anchor = self._anchor
        if anchor is None:
            self._anchor = p
        else:
            d_km = haversine_km(anchor.lat, anchor.lon, p.lat, p.lon)
            if d_km * 1000 > STAY_RADIUS_M:
                self.distance_km += d_km
                self._anchor = p
        a = self._prev
        if a is not None:
            if p.speed and p.speed > self.max_speed_kmh:
                self.max_speed_kmh = float(p.speed)
            dt = (p.time_id - a.time_id).total_seconds()
            if 0 < dt < 3600 and (p.speed or 0) > 3:
                self.moving_s += int(dt)
        self._prev = p


def simplify(points: Sequence[tuple[float, float]], tolerance_m: float) -> list[tuple[float, float]]:
    """Douglas-Peucker on ``[lon, lat]`` points; no kept-out point is further than ``tolerance_m`` from the line.

    Uses a local equirectangular projection around the mean latitude.
    shortcut: a track crossing the antimeridian is distorted there; fine for the overview map.
    """
    n = len(points)
    if n < 3:
        return list(points)
    k = cos(radians(sum(lat for _, lat in points) / n))
    m_per_deg = radians(1) * EARTH_KM * 1000
    xy = [(lon * k * m_per_deg, lat * m_per_deg) for lon, lat in points]
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    while stack:
        i, j = stack.pop()
        (ax, ay), (bx, by) = xy[i], xy[j]
        dx, dy = bx - ax, by - ay
        seg2 = dx * dx + dy * dy
        best, best_d = -1, tolerance_m
        for m in range(i + 1, j):
            px, py = xy[m]
            # Distance to the segment, not the infinite line, so loops (start == end) work.
            t = 0.0 if seg2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / seg2))
            d = sqrt((px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2)
            if d > best_d:
                best, best_d = m, d
        if best >= 0:
            keep[best] = True
            stack += [(i, best), (best, j)]
    return [p for p, kept in zip(points, keep, strict=True) if kept]


def simplify_track(
    points: Sequence[tuple[float, float]],
    tolerance_m: float,
    max_points: int,
) -> list[tuple[float, float]]:
    """:func:`simplify`, doubling the tolerance until at most ``max_points`` remain.

    Each pass works on the previous result: much faster on long tracks, and the
    error stays below twice the final tolerance.
    """
    out = simplify(points, tolerance_m)
    while len(out) > max_points:
        tolerance_m *= 2
        out = simplify(out, tolerance_m)
    return out


def to_gpx(positions: Iterable[Position], name: str = "track") -> Generator[str, None, None]:
    """Serialise positions to a GPX 1.1 ``<trk>`` document containing only location and time."""
    yield '<?xml version="1.0" encoding="UTF-8"?>\n'
    yield '<gpx version="1.1" creator="gps-tracker" xmlns="http://www.topografix.com/GPX/1/1">\n'
    yield f"<trk><name>{_xml_escape(name)}</name><trkseg>\n"
    for p in positions:
        time_str = as_utc(p.time_id).strftime("%Y-%m-%dT%H:%M:%SZ")
        yield f'<trkpt lat="{p.lat}" lon="{p.lon}"><time>{time_str}</time></trkpt>\n'
    yield "</trkseg></trk></gpx>\n"


def _xml_escape(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")
