from datetime import UTC, datetime, timedelta
from itertools import pairwise
from types import SimpleNamespace

from tracker_core import analytics

DRIFT_LAT = 120 / 111_320


def _p(
    t: datetime,
    lon: float,
    lat: float,
    speed: float | None = None,
) -> SimpleNamespace:
    return SimpleNamespace(
        time_id=t,
        lon=lon,
        lat=lat,
        speed=speed,
        altitude=None,
        satellites=None,
    )


def test_haversine_known_distance():
    # Berlin -> Paris ~ 878 km
    d = analytics.haversine_km(52.52, 13.405, 48.8566, 2.3522)
    assert 870 < d < 890


def test_detect_trips_simple():
    base = datetime(2025, 1, 1, 8, tzinfo=UTC)
    # drive 0..30min
    pts = [_p(base + timedelta(minutes=i), 13.405 + i * 0.001, 52.52, speed=60.0) for i in range(31)]
    # stop 30..50min same spot
    pts.extend(_p(base + timedelta(minutes=i), 13.405 + 30 * 0.001, 52.52, speed=0.0) for i in range(31, 51))
    # drive again 50..70min
    pts.extend(
        _p(
            base + timedelta(minutes=i),
            13.405 + 30 * 0.001 + (i - 50) * 0.001,
            52.52,
            speed=60.0,
        )
        for i in range(51, 71)
    )
    trips = analytics.detect_trips(pts)
    assert len(trips) == 2
    assert all(t.distance_km > 0.5 for t in trips)


def test_overnight_detect():
    # device idle from 22:00 to 09:00 next day at lat 52, lon 13
    base = datetime(2025, 1, 1, 22, 0, tzinfo=UTC)
    pts = [_p(base + timedelta(minutes=i * 30), 13.0, 52.0, speed=0.0) for i in range(24)]
    overnights = analytics.detect_overnights(pts)
    assert len(overnights) == 1
    assert overnights[0].duration_s >= 4 * 3600


def test_overnight_detect_tolerates_gps_drift():
    # 22:00-06:00 at lon 0 (local 02:00 inside), fixes alternate ~120 m north of the first fix
    base = datetime(2025, 1, 1, 22, 0, tzinfo=UTC)
    pts = [_p(base + timedelta(minutes=i * 15), 0.0, 45.0 + (DRIFT_LAT if i % 2 else 0.0)) for i in range(33)]
    overnights = analytics.detect_overnights(pts)
    assert len(overnights) == 1
    assert overnights[0].duration_s == 8 * 3600


def test_detect_trips_still_splits_at_80m():
    # a 10-min wait whose fixes drift ~120 m is not a stop for trip splitting
    base = datetime(2025, 1, 1, 8, tzinfo=UTC)
    pts = [_p(base + timedelta(minutes=i), 13.405 + i * 0.001, 52.52, speed=60.0) for i in range(31)]
    pts.extend(
        _p(base + timedelta(minutes=i), 13.435, 52.52 + (DRIFT_LAT if i % 2 else 0.0), speed=0.0) for i in range(31, 51)
    )
    pts.extend(_p(base + timedelta(minutes=i), 13.435 + (i - 50) * 0.001, 52.52, speed=60.0) for i in range(51, 71))
    assert len(analytics.detect_trips(pts)) == 1


def test_mileage_buckets_by_day():
    base = datetime(2025, 1, 1, 8, tzinfo=UTC)
    pts = [
        _p(base, 13.0, 52.0),
        _p(base + timedelta(minutes=10), 13.05, 52.0),  # ~3.4 km same day
        _p(base + timedelta(days=1, minutes=10), 13.1, 52.0),  # gap >1h, skipped
        _p(base + timedelta(days=1, minutes=20), 13.15, 52.0),  # ~3.4 km next day
    ]
    buckets = analytics.mileage_buckets(pts, "day")
    assert len(buckets) == 2
    assert buckets[0][1] > 2
    assert buckets[1][1] > 2


def test_gpx_csv_serialize():
    base = datetime(2025, 1, 1, 8, tzinfo=UTC)
    pts = [
        _p(base, 13.0, 52.0, speed=10),
        _p(base + timedelta(minutes=1), 13.001, 52.0, speed=20),
    ]
    gpx = "".join(analytics.to_gpx(pts, name="test"))
    assert "<trkpt" in gpx
    assert 'lat="52.0"' in gpx
    csv = "".join(analytics.to_csv(pts))
    assert csv.startswith("time_id,lat,lon")
    assert csv.count("\n") == 3  # header + 2 rows + trailing newline


# --- Douglas-Peucker -------------------------------------------------------

M_PER_DEG = 111_195  # metres per degree latitude (EARTH_KM)


def test_simplify_straight_line_keeps_ends():
    pts = [(13.0 + i * 0.001, 52.0) for i in range(50)]
    assert analytics.simplify(pts, 5.0) == [pts[0], pts[-1]]


def test_simplify_l_shape_keeps_corner():
    leg1 = [(13.0 + i * 0.001, 52.0) for i in range(11)]
    leg2 = [(13.01, 52.0 + i * 0.001) for i in range(1, 11)]
    assert analytics.simplify(leg1 + leg2, 5.0) == [leg1[0], leg1[-1], leg2[-1]]


def test_simplify_respects_tolerance():
    # Zig-zag with 30 m amplitude: a 50 m tolerance flattens it, a 10 m one keeps every peak.
    amp = 30 / M_PER_DEG
    pts = [(13.0 + i * 0.001, 52.0 + (amp if i % 2 else 0.0)) for i in range(41)]
    assert analytics.simplify(pts, 50.0) == [pts[0], pts[-1]]
    assert analytics.simplify(pts, 10.0) == pts
    # Points dropped at 20 m stay within 20 m of the kept polyline (on a line along a parallel: the lat offset).
    wiggle = [(13.0 + i * 0.0005, 52.0 + ((i * 7) % 5) * 4 / M_PER_DEG) for i in range(200)]
    kept = analytics.simplify(wiggle, 20.0)
    assert len(kept) < len(wiggle)
    assert kept[0] == wiggle[0] and kept[-1] == wiggle[-1]
    for lon, lat in wiggle:
        a, b = next((a, b) for a, b in pairwise(kept) if a[0] <= lon <= b[0])
        t = (lon - a[0]) / (b[0] - a[0])
        assert abs(lat - (a[1] + t * (b[1] - a[1]))) * M_PER_DEG <= 20.0 + 1e-6


def test_simplify_track_caps_points():
    amp = 30 / M_PER_DEG
    pts = [(13.0 + i * 0.001, 52.0 + (amp if i % 2 else 0.0)) for i in range(101)]
    assert len(analytics.simplify_track(pts, 10.0, max_points=1000)) == 101
    capped = analytics.simplify_track(pts, 10.0, max_points=10)
    assert 2 <= len(capped) <= 10
    assert capped[0] == pts[0] and capped[-1] == pts[-1]


def test_track_totals():
    base = datetime(2025, 1, 1, 8, tzinfo=UTC)
    totals = analytics.TrackTotals()
    for i, (dt, speed) in enumerate([(0, 50.0), (60, 60.0), (120, 2.0), (4000, 70.0)]):
        totals.add(_p(base + timedelta(seconds=dt), 13.0 + i * 0.01, 52.0, speed=speed))
    assert totals.moving_s == 60  # 60..120 too slow, 120..4000 a gap over 1 h
    assert totals.max_speed_kmh == 70.0
    assert abs(totals.distance_km - 3 * analytics.haversine_km(52.0, 13.0, 52.0, 13.01)) < 1e-9
