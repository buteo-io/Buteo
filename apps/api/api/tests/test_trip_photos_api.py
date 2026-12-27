"""``POST /trips/{trip_id}/photos``: one photo in, attached to or creating a Place on the Trip.

``POST /trips/{trip_id}/media/known-hashes``: which original hashes are already stored.

``POST /photos`` and ``POST /media/known-hashes``: the same without a given Trip.

Each request is all-or-nothing: a failure leaves no Place, media row or file behind.
"""

from __future__ import annotations

import hashlib
import shutil
import subprocess
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest
from api import media_clean
from click.testing import CliRunner
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from tracker_core.cli.manage import cli
from tracker_core.internal.appctx.config import AppConfig
from tracker_core.store.models import Place, PlaceMedia
from tracker_core.store.tenant_db_manager import tenant_db_manager

from .conftest import Account
from .test_media_cleaning import _jpeg, _row

pytestmark = pytest.mark.asyncio

# ~111 m per 0.001° latitude.
LAT, LON = 52.5, 13.4
TOWNS_FIXTURE = Path(__file__).parent / "fixtures" / "cities500-sample.txt"
POIS_FIXTURE = Path(__file__).parent / "fixtures" / "allCountries-sample.txt"


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(AppConfig, "data_dir", str(tmp_path))
    return tmp_path


async def _trip(authed: httpx.AsyncClient, account: Account) -> str:
    start = datetime.now(UTC) - timedelta(days=3)
    r = await authed.post(
        "/trips",
        json={"device_id": str(account.device_pid), "name": "t", "started_at": start.isoformat()},
    )
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _photo(lat: float | None = LAT, lon: float | None = LON, **kw) -> bytes:
    # Small and position-dependent bytes: every position gives a distinct hash.
    return _jpeg(width=64, height=48, lat=lat, lon=lon, **kw)


async def _post(
    authed: httpx.AsyncClient, trip_id: str, content: bytes, data: dict | None = None, **headers
) -> httpx.Response:
    return await authed.post(
        f"/trips/{trip_id}/photos",
        files={"file": ("IMG_1.jpg", content, "image/jpeg")},
        data=data,
        headers=headers,
    )


async def _counts(account: Account) -> tuple[int, int]:
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        return (
            await s.scalar(select(func.count()).select_from(Place)),
            await s.scalar(select(func.count()).select_from(PlaceMedia)),
        )


def _files(root: Path) -> list[Path]:
    return [p for p in (root / "uploads").rglob("*") if p.is_file()]


async def test_creates_attaches_and_skips_duplicates(authed, account, data_dir):
    trip = await _trip(authed, account)

    r = await _post(authed, trip, _photo())
    assert r.status_code == 200, r.text
    first = r.json()
    assert first["status"] == "created"

    r = await _post(authed, trip, _photo(lat=LAT + 0.0015))  # ~167 m away
    attached = r.json()
    assert (attached["status"], attached["place_id"]) == ("attached", first["place_id"])

    r = await _post(authed, trip, _photo(lat=LAT + 0.003))  # ~333 m away
    assert r.json()["status"] == "created"
    assert r.json()["place_id"] != first["place_id"]

    assert await _counts(account) == (2, 3)
    r = await _post(authed, trip, _photo())
    assert r.status_code == 200
    assert r.json() == {**first, "status": "duplicate"}
    assert await _counts(account) == (2, 3)
    assert len(_files(data_dir)) == 3

    media = (await authed.get(f"/places/{first['place_id']}/media")).json()
    assert {m["id"] for m in media} == {first["media_id"], attached["media_id"]}


async def test_same_photo_reencoded_is_a_duplicate_by_capture_time_and_position(authed, account, data_dir):
    # iPhone Safari converts HEIC to JPEG on every pick: same EXIF, different bytes.
    trip = await _trip(authed, account)
    first = (await _post(authed, trip, _photo(sub_sec_time_original="123"))).json()

    r = await _post(authed, trip, _jpeg(width=65, height=48, lat=LAT, lon=LON, sub_sec_time_original="123"))
    assert r.status_code == 200, r.text
    assert r.json() == {**first, "status": "duplicate"}
    assert await _counts(account) == (1, 1)
    assert len(_files(data_dir)) == 1


async def test_burst_photos_in_the_same_second_are_not_duplicates(authed, account, data_dir):
    trip = await _trip(authed, account)
    r1 = await _post(authed, trip, _photo(sub_sec_time_original="120"))
    r2 = await _post(authed, trip, _photo(sub_sec_time_original="450"))
    assert (r1.json()["status"], r2.json()["status"]) == ("created", "attached")
    assert await _counts(account) == (1, 2)


async def test_does_not_attach_to_places_outside_the_trip(authed, account, data_dir):
    trip = await _trip(authed, account)
    r = await authed.post("/places", json={"name": "Lake", "lon": LON, "lat": LAT, "place_category": "POI"})
    assert r.status_code == 200
    r = await _post(authed, trip, _photo())
    assert r.json()["status"] == "created"


async def test_created_place_is_linked_and_named_with_local_capture_date(authed, account, data_dir):
    trip = await _trip(authed, account)
    # 23:30 at UTC-6 is already the 15th in UTC: the name must use the local day.
    late = {"date_time_original": "2026:01:14 23:30:00", "offset_time_original": "-06:00"}

    r = await _post(authed, trip, _photo(**late))
    pid = r.json()["place_id"]
    r = await _post(authed, trip, _photo(lat=LAT + 0.01, **late), **{"Accept-Language": "de-DE,de;q=0.9"})
    pid_de = r.json()["place_id"]
    r = await _post(authed, trip, _photo(lat=LAT + 0.02, **late), **{"Accept-Language": "fr"})
    pid_fr = r.json()["place_id"]

    places = {p["id"]: p for p in (await authed.get(f"/trips/{trip}/places")).json()}
    assert places[pid]["name"] == "Photo · Jan 14, 2026"
    assert places[pid_de]["name"] == "Foto · 14. Jan. 2026"
    assert places[pid_fr]["name"] == "Photo · Jan 14, 2026"  # unsupported language: English
    assert places[pid]["place_category"] == "POI"
    assert (places[pid]["lat"], places[pid]["lon"]) == pytest.approx((LAT, LON))
    assert places[pid]["trip_ids"] == [trip]


async def test_created_place_is_named_after_nearest_town(authed, account, data_dir):
    result = CliRunner().invoke(cli, ["import-towns", "--source", str(TOWNS_FIXTURE)])
    assert result.exit_code == 0, result.output
    trip = await _trip(authed, account)
    late = {"date_time_original": "2026:01:14 23:30:00", "offset_time_original": "-06:00"}

    # Exact spot of the PPLX district "Centro"; a bit north of it, Cancún is nearer instead.
    r = await _post(authed, trip, _photo(lat=21.16, lon=-86.85, **late))
    pid = r.json()["place_id"]
    r = await _post(authed, trip, _photo(lat=21.17, lon=-86.85, **late), **{"Accept-Language": "de"})
    pid_de = r.json()["place_id"]
    r = await _post(authed, trip, _photo(lat=21.16, lon=-86.0, **late))  # no Town within 15 km
    pid_far = r.json()["place_id"]

    places = {p["id"]: p["name"] for p in (await authed.get(f"/trips/{trip}/places")).json()}
    assert places == {
        pid: "Centro · Jan 14, 2026",
        pid_de: "Cancún · 14. Jan. 2026",
        pid_far: "Photo · Jan 14, 2026",
    }


async def test_created_place_is_named_after_nearest_poi_else_town(authed, account, data_dir):
    for cmd, source in (("import-towns", TOWNS_FIXTURE), ("import-pois", POIS_FIXTURE)):
        result = CliRunner().invoke(cli, [cmd, "--source", str(source)])
        assert result.exit_code == 0, result.output
    trip = await _trip(authed, account)
    day = {"date_time_original": "2026:01:14 12:00:00", "offset_time_original": "-05:00"}

    # ~100 m from the beach; the lake on the exact spot is not a POI.
    pid_poi = (await _post(authed, trip, _photo(lat=21.161, lon=-86.8, **day))).json()["place_id"]
    # ~5 km from the beach, no POI within 1 km: next Town (exact spot of the district "Centro").
    pid_town = (await _post(authed, trip, _photo(lat=21.16, lon=-86.85, **day))).json()["place_id"]

    places = {p["id"]: p["name"] for p in (await authed.get(f"/trips/{trip}/places")).json()}
    assert places == {pid_poi: "Playa Gaviota Azul · Jan 14, 2026", pid_town: "Centro · Jan 14, 2026"}


async def test_attaching_keeps_a_renamed_place_name(authed, account, data_dir):
    trip = await _trip(authed, account)
    pid = (await _post(authed, trip, _photo())).json()["place_id"]
    body = {"name": "Lake", "lat": LAT, "lon": LON, "place_category": "POI", "trip_ids": [trip]}
    r = await authed.patch(f"/places/{pid}", json=body)
    assert r.status_code == 200, r.text

    r = await _post(authed, trip, _photo(lat=LAT + 0.0015))
    assert (r.json()["status"], r.json()["place_id"]) == ("attached", pid)
    places = (await authed.get(f"/trips/{trip}/places")).json()
    assert [p["name"] for p in places] == ["Lake"]


def _sha(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


# What a browser canvas puts out: pixels, no EXIF.
RESIZED = _jpeg(width=32, height=24, orientation=None, lat=None, lon=None, date_time_original=None)


async def test_resized_photo_takes_its_metadata_from_the_form(authed, account, data_dir):
    trip = await _trip(authed, account)
    original = _photo()
    # The original's hash and raw EXIF as exifr reads it; 23:30 at UTC-6 is the 15th in UTC.
    meta = {
        "sha256": _sha(original),
        "lat": str(LAT),
        "lon": str(LON),
        "datetime_original": "2026:01:14 23:30:00",
        "offset_time_original": "-06:00",
        "subsec_time_original": "5",
    }

    r = await _post(authed, trip, RESIZED, data=meta)
    assert r.status_code == 200, r.text
    row = await _row(account, PlaceMedia, r.json()["media_id"])
    assert row.sha256_original == _sha(original)
    assert row.taken_at.replace(tzinfo=UTC) == datetime(2026, 1, 15, 5, 30, 0, 500000, tzinfo=UTC)
    assert (row.lat, row.lon) == (LAT, LON)
    places = (await authed.get(f"/trips/{trip}/places")).json()
    assert [p["name"] for p in places] == ["Photo · Jan 14, 2026"]


async def test_resized_photo_is_a_duplicate_of_its_uploaded_original(authed, account, data_dir):
    trip = await _trip(authed, account)
    original = _photo()
    first = (await _post(authed, trip, original)).json()
    # Elsewhere and without a Capture time: only the original's hash matches.
    r = await _post(authed, trip, RESIZED, data={"sha256": _sha(original), "lat": str(LAT + 1), "lon": str(LON)})
    assert r.json() == {**first, "status": "duplicate"}
    assert await _counts(account) == (1, 1)


async def test_ignores_non_ascii_digit_subsec(authed, account, data_dir):
    trip = await _trip(authed, account)
    meta = {"sha256": "a" * 64, "lat": str(LAT), "lon": str(LON), "datetime_original": "2026:01:14 15:30:00"}
    r = await _post(authed, trip, RESIZED, data={**meta, "subsec_time_original": "²"})  # isdigit() but not int()
    assert r.status_code == 200, r.text


@pytest.mark.parametrize(
    "meta",
    [
        {"sha256": "not-a-hash", "lat": str(LAT), "lon": str(LON)},
        {"sha256": "a" * 64, "lat": "91", "lon": str(LON)},
        {"sha256": "a" * 64, "lat": str(LAT), "lon": str(LON), "datetime_original": "x" * 33},
    ],
)
async def test_rejects_malformed_form_metadata(authed, account, data_dir, meta):
    trip = await _trip(authed, account)
    r = await _post(authed, trip, RESIZED, data=meta)
    assert r.status_code == 422
    assert await _counts(account) == (0, 0)


@pytest.mark.parametrize(("lat", "lon"), [(None, None), (0.0, 0.0)])
async def test_rejects_photo_without_gps(authed, account, data_dir, lat, lon):
    trip = await _trip(authed, account)
    r = await _post(authed, trip, _photo(lat=lat, lon=lon))
    assert r.status_code == 422
    assert await _counts(account) == (0, 0)
    assert list(data_dir.glob("uploads/*/*")) == []


MOV = (Path(__file__).parent / "fixtures" / "iphone-location.mov").read_bytes()  # at LAT, LON
needs_ffmpeg = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg not installed")


async def _post_video(authed: httpx.AsyncClient, trip_id: str, content: bytes) -> httpx.Response:
    return await authed.post(
        f"/trips/{trip_id}/photos",
        files={"file": ("IMG_0001.MOV", content, "video/quicktime")},
    )


@needs_ffmpeg
async def test_video_creates_attaches_and_skips_duplicates(authed, account, data_dir):
    trip = await _trip(authed, account)

    r = await _post_video(authed, trip, MOV)
    assert r.status_code == 200, r.text
    first = r.json()
    assert first["status"] == "created"
    places = (await authed.get(f"/trips/{trip}/places")).json()
    assert [p["name"] for p in places] == ["Photo · Jan 14, 2026"]
    media = (await authed.get(f"/places/{first['place_id']}/media")).json()
    assert [(m["media_type"], m["filename_original"]) for m in media] == [("video", "IMG_0001.MOV")]

    r = await _post(authed, trip, _photo(lat=LAT + 0.0015))  # a photo ~167 m away joins the video's Place
    assert (r.json()["status"], r.json()["place_id"]) == ("attached", first["place_id"])

    r = await _post_video(authed, trip, MOV)
    assert r.json() == {**first, "status": "duplicate"}
    assert await _counts(account) == (1, 2)
    assert len(_files(data_dir)) == 2


@needs_ffmpeg
async def test_rejects_video_without_gps(authed, account, data_dir, tmp_path):
    src, bare = tmp_path / "in.mov", tmp_path / "bare.mov"
    src.write_bytes(MOV)
    subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(src), "-map_metadata", "-1", "-c", "copy", str(bare)], check=True
    )
    trip = await _trip(authed, account)
    r = await _post_video(authed, trip, bare.read_bytes())
    assert r.status_code == 422
    assert await _counts(account) == (0, 0)
    assert _files(data_dir) == []


@needs_ffmpeg
async def test_failed_video_rewrap_leaves_nothing_behind(authed, account, data_dir, monkeypatch):
    async def broken(src, dest):
        dest.write_bytes(b"partial")
        raise media_clean.UnreadableVideoError("boom")

    monkeypatch.setattr(media_clean, "clean_video", broken)
    trip = await _trip(authed, account)
    r = await _post_video(authed, trip, MOV)
    assert r.status_code == 400
    assert await _counts(account) == (0, 0)
    assert list(data_dir.glob("uploads/*/*")) == []


async def test_failed_file_write_leaves_nothing_behind(authed, account, data_dir, monkeypatch):
    trip = await _trip(authed, account)
    real_write = Path.write_bytes

    def half_write(self, data):
        real_write(self, data[: len(data) // 2])
        raise OSError("disk full")

    monkeypatch.setattr(Path, "write_bytes", half_write)
    with pytest.raises(OSError):
        await _post(authed, trip, _photo())
    monkeypatch.undo()
    assert await _counts(account) == (0, 0)
    assert list(data_dir.glob("uploads/*/*")) == []  # no file, no empty Place folder


async def test_failed_commit_leaves_nothing_behind(authed, account, data_dir, monkeypatch):
    trip = await _trip(authed, account)

    async def boom(self):
        raise RuntimeError("commit failed")

    monkeypatch.setattr(AsyncSession, "commit", boom)
    with pytest.raises(RuntimeError):
        await _post(authed, trip, _photo())
    monkeypatch.undo()
    assert await _counts(account) == (0, 0)
    assert list(data_dir.glob("uploads/*/*")) == []


async def test_foreign_trip_is_404(authed, other_authed, other_account, data_dir):
    trip = await _trip(other_authed, other_account)
    r = await _post(authed, trip, _photo())
    assert r.status_code == 404


async def test_known_hashes_returns_only_this_users_known_subset(
    authed, account, other_authed, other_account, data_dir
):
    trip = await _trip(authed, account)
    mine, theirs, unknown = _photo(), _photo(lat=LAT + 0.01), _photo(lat=LAT + 0.02)
    await _post(authed, trip, mine)
    await _post(other_authed, await _trip(other_authed, other_account), theirs)
    h_mine, h_theirs, h_unknown = (hashlib.sha256(b).hexdigest() for b in (mine, theirs, unknown))

    r = await authed.post(
        f"/trips/{trip}/media/known-hashes",
        json={"hashes": [h_mine, h_theirs, h_unknown]},
    )
    assert r.status_code == 200, r.text
    assert r.json() == {"known": [h_mine]}


async def test_known_hashes_matches_a_reencoded_photo_by_its_raw_exif_capture(authed, account, data_dir):
    trip = await _trip(authed, account)
    await _post(authed, trip, _photo(sub_sec_time_original="123"))
    # A re-encoded copy has an unknown hash; its EXIF as the browser reads it identifies it.
    exif = {"datetime_original": "2026:01:14 15:30:00", "offset_time_original": "+02:00", "lat": LAT, "lon": LON}
    reencoded, burst, other_spot = "a" * 64, "b" * 64, "c" * 64

    r = await authed.post(
        f"/trips/{trip}/media/known-hashes",
        json={
            "hashes": [reencoded, burst, other_spot],
            "captures": [
                {"sha256": reencoded, **exif, "subsec_time_original": "123"},
                {"sha256": burst, **exif, "subsec_time_original": "450"},
                {"sha256": other_spot, **exif, "subsec_time_original": "123", "lat": LAT + 1e-9},
            ],
        },
    )
    assert r.status_code == 200, r.text
    assert r.json() == {"known": [reencoded]}


async def test_known_hashes_rejects_more_than_1000(authed, account, data_dir):
    trip = await _trip(authed, account)
    r = await authed.post(f"/trips/{trip}/media/known-hashes", json={"hashes": ["0" * 64] * 1001})
    assert r.status_code == 422
    capture = {"sha256": "0" * 64, "datetime_original": "2026:01:14 15:30:00", "lat": LAT, "lon": LON}
    r = await authed.post(f"/trips/{trip}/media/known-hashes", json={"hashes": [], "captures": [capture] * 1001})
    assert r.status_code == 422
    r = await authed.post(f"/trips/{trip}/media/known-hashes", json={"hashes": ["0" * 64] * 1000})
    assert r.status_code == 200
    assert r.json() == {"known": []}


async def test_known_hashes_foreign_trip_is_404(authed, other_authed, other_account, data_dir):
    trip = await _trip(other_authed, other_account)
    r = await authed.post(f"/trips/{trip}/media/known-hashes", json={"hashes": []})
    assert r.status_code == 404


# The default test photo: 2026-01-14 15:30 at +02:00.
CAPTURE = datetime(2026, 1, 14, 13, 30, tzinfo=UTC)


async def _trip_between(authed: httpx.AsyncClient, account: Account, start: datetime, end: datetime | None) -> str:
    body = {"device_id": str(account.device_pid), "name": "t", "started_at": start.isoformat()}
    r = await authed.post("/trips", json={**body, "ended_at": end.isoformat() if end else None})
    assert r.status_code == 200, r.text
    return r.json()["id"]


async def _post_any(authed: httpx.AsyncClient, content: bytes, data: dict | None = None) -> httpx.Response:
    return await authed.post("/photos", files={"file": ("IMG_1.jpg", content, "image/jpeg")}, data=data)


async def _place(authed: httpx.AsyncClient, pid: str) -> dict:
    return next(p for p in (await authed.get("/places")).json() if p["id"] == pid)


async def test_photo_without_trip_auto_picks_the_latest_started_trip_spanning_its_capture_time(
    authed, account, data_dir
):
    await _trip_between(authed, account, CAPTURE - timedelta(days=10), CAPTURE + timedelta(days=1))
    later = await _trip_between(authed, account, CAPTURE - timedelta(days=1), CAPTURE + timedelta(hours=1))
    await _trip_between(authed, account, CAPTURE + timedelta(minutes=1), CAPTURE + timedelta(days=2))  # starts after

    r = await _post_any(authed, _photo())
    assert r.status_code == 200, r.text
    assert (r.json()["status"], r.json()["trip_id"]) == ("created", later)
    assert (await _place(authed, r.json()["place_id"]))["trip_ids"] == [later]

    r = await _post_any(authed, _photo(lat=LAT + 0.0015))  # ~167 m: joins that Trip's Place
    assert (r.json()["status"], r.json()["trip_id"]) == ("attached", later)


async def test_photo_auto_matches_an_ongoing_trip(authed, account, data_dir):
    trip = await _trip_between(authed, account, CAPTURE - timedelta(days=1), None)
    r = await _post_any(authed, _photo(), data={"trip": "auto"})
    assert r.json()["trip_id"] == trip


async def test_photo_without_matching_trip_goes_on_no_trip(authed, account, data_dir):
    trip = await _trip(authed, account)  # started 3 days ago, long after the Capture time
    near_trip_place = (await _post(authed, trip, _photo(lat=LAT + 0.0005))).json()["place_id"]

    r = await _post_any(authed, _photo(sub_sec_time_original="1"))
    assert r.status_code == 200, r.text
    out = r.json()
    assert (out["status"], out["trip_id"]) == ("created", None)
    assert out["place_id"] != near_trip_place  # a Place on a Trip is no candidate
    assert (await _place(authed, out["place_id"]))["trip_ids"] == []


async def test_photo_without_capture_time_goes_on_no_trip(authed, account, data_dir):
    await _trip_between(authed, account, datetime.now(UTC) - timedelta(days=1), None)
    r = await _post_any(authed, _photo(date_time_original=None, offset_time_original=None))
    assert (r.json()["status"], r.json()["trip_id"]) == ("created", None)


async def test_photo_trip_none_attaches_to_nearest_place_on_no_trip(authed, account, data_dir):
    await _trip_between(authed, account, CAPTURE - timedelta(days=1), None)  # would match by date
    r = await authed.post("/places", json={"name": "Lake", "lon": LON, "lat": LAT + 0.001, "place_category": "POI"})
    lake = r.json()["id"]

    r = await _post_any(authed, _photo(), data={"trip": "none"})
    assert r.status_code == 200, r.text
    assert r.json() == {**r.json(), "status": "attached", "place_id": lake, "trip_id": None}


async def test_photo_trip_rejects_unknown_value(authed, account, data_dir):
    r = await _post_any(authed, _photo(), data={"trip": "trp_x"})
    assert r.status_code == 422
    assert await _counts(account) == (0, 0)


async def test_duplicates_are_found_across_both_upload_routes(authed, account, data_dir):
    trip = await _trip(authed, account)
    first = (await _post(authed, trip, _photo())).json()
    r = await _post_any(authed, _photo())
    assert r.json() == {**first, "status": "duplicate", "trip_id": None}

    second = (await _post_any(authed, _photo(lat=LAT + 0.01))).json()
    r = await _post(authed, trip, _photo(lat=LAT + 0.01))
    assert r.json() == {k: second[k] for k in ("place_id", "media_id")} | {"status": "duplicate"}
    assert await _counts(account) == (2, 2)


@pytest.mark.parametrize(("lat", "lon"), [(None, None), (0.0, 0.0)])
async def test_photo_without_trip_rejects_photo_without_gps(authed, account, data_dir, lat, lon):
    r = await _post_any(authed, _photo(lat=lat, lon=lon))
    assert r.status_code == 422
    assert await _counts(account) == (0, 0)


async def test_user_known_hashes_without_trip(authed, account, data_dir):
    photo = _photo()
    await _post_any(authed, photo)
    r = await authed.post("/media/known-hashes", json={"hashes": [_sha(photo), "0" * 64]})
    assert r.status_code == 200, r.text
    assert r.json() == {"known": [_sha(photo)]}


async def test_owner_media_carry_capture_time_oldest_first(authed, account, data_dir):
    trip = await _trip(authed, account)
    late = (await _post(authed, trip, _photo(date_time_original="2026:01:15 10:00:00"))).json()
    early = (await _post(authed, trip, _photo(date_time_original="2026:01:14 09:00:00"))).json()
    pid = early["place_id"]

    media = (await authed.get(f"/places/{pid}/media")).json()
    assert [(m["id"], m["taken_at"]) for m in media] == [
        (early["media_id"], "2026-01-14T07:00:00Z"),
        (late["media_id"], "2026-01-15T08:00:00Z"),
    ]
    assert [m["id"] for m in (await _place(authed, pid))["media"]] == [early["media_id"], late["media_id"]]
