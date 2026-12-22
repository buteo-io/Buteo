"""Image cleaning on upload: EXIF/GPS strip, downscale, Capture time, duplicates.

Every image uploaded to a Place or an Overnight spot is stored as a cleaned
JPEG (ADR 0001). The media row privately records the Capture time, the precise
position and the hash of the original. Neither the position nor the original
filename may reach a Share link.
"""

from __future__ import annotations

import io
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pillow_heif
import pytest
from PIL import Image
from PIL.TiffImagePlugin import IFDRational
from sqlalchemy import select
from tracker_core.internal.appctx.config import AppConfig
from tracker_core.store.models import (
    OvernightSpot,
    OvernightSpotMedia,
    PlaceMedia,
    Trip,
)
from tracker_core.store.tenant_db_manager import tenant_db_manager

from .conftest import Account
from .test_public_share_media import _provision_no_underscores, _purge_custom

pytestmark = pytest.mark.asyncio


@pytest.fixture
async def account() -> AsyncIterator[Account]:
    """No underscores in tenant_id: required for share-token routing."""
    acc = await _provision_no_underscores("media-cleaning@test.example")
    try:
        yield acc
    finally:
        await _purge_custom(acc.tenant_id)


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(AppConfig, "data_dir", str(tmp_path))
    return tmp_path


def _dms(value: float) -> tuple[IFDRational, IFDRational, IFDRational]:
    degrees = int(value)
    minutes = int((value - degrees) * 60)
    seconds = ((value - degrees) * 60 - minutes) * 60
    return (
        IFDRational(degrees, 1),
        IFDRational(minutes, 1),
        IFDRational(round(seconds * 10000), 10000),
    )


def _exif(
    *,
    orientation: int | None = 6,
    lat: float | None = 52.5,
    lon: float | None = 13.4,
    date_time_original: str | None = "2026:01:14 15:30:00",
    offset_time_original: str | None = "+02:00",
    sub_sec_time_original: str | None = None,
) -> Image.Exif:
    exif = Image.Exif()
    if orientation is not None:
        exif[0x0112] = orientation
    if lat is not None and lon is not None:
        exif[0x8825] = {
            1: "N" if lat >= 0 else "S",
            2: _dms(abs(lat)),
            3: "E" if lon >= 0 else "W",
            4: _dms(abs(lon)),
        }
    exif_ifd = {}
    if date_time_original is not None:
        exif_ifd[0x9003] = date_time_original
    if offset_time_original is not None:
        exif_ifd[0x9011] = offset_time_original
    if sub_sec_time_original is not None:
        exif_ifd[0x9291] = sub_sec_time_original
    if exif_ifd:
        exif[0x8769] = exif_ifd
    return exif


XMP_WITH_GPS = (
    b'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    b'<rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="52,30.0N"/>'
    b"</rdf:RDF></x:xmpmeta>"
)


def _jpeg(width: int = 4000, height: int = 3000, **exif_kwargs) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (width, height), (200, 40, 40)).save(
        buf,
        format="JPEG",
        exif=_exif(**exif_kwargs),
        xmp=XMP_WITH_GPS,
    )
    return buf.getvalue()


def _heic() -> bytes:
    buf = io.BytesIO()
    pillow_heif.from_pillow(Image.new("RGB", (800, 600), (10, 200, 10))).save(
        buf,
        format="HEIF",
        exif=_exif().tobytes(),
    )
    return buf.getvalue()


def _image(fmt: str) -> bytes:
    """PNG (with alpha) or WebP carrying EXIF GPS."""
    buf = io.BytesIO()
    Image.new("RGBA", (300, 200), (0, 0, 255, 128)).save(buf, format=fmt, exif=_exif(orientation=None))
    return buf.getvalue()


def _assert_clean_jpeg(content: bytes) -> Image.Image:
    out = Image.open(io.BytesIO(content))
    assert out.format == "JPEG"
    assert dict(out.getexif()) == {}
    assert not {"exif", "xmp", "XML:com.adobe.xmp"} & out.info.keys()
    assert b"GPS" not in content
    return out


async def _place(authed: httpx.AsyncClient) -> str:
    r = await authed.post(
        "/places",
        json={"name": "Cenote", "lon": 13.0, "lat": 52.0, "place_category": "POI"},
    )
    assert r.status_code == 200, r.text
    return r.json()["id"]


async def _spot(authed: httpx.AsyncClient, account: Account) -> tuple[str, str]:
    start = datetime.now(UTC) - timedelta(days=5)
    r = await authed.post(
        "/trips",
        json={
            "device_id": str(account.device_pid),
            "name": "t",
            "started_at": start.isoformat(),
        },
    )
    assert r.status_code == 200, r.text
    trip_id = r.json()["id"]
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        trip = (await s.execute(select(Trip).where(Trip.public_id == trip_id))).scalar_one()
        spot = OvernightSpot(
            user_id=account.user_id,
            trip_id=trip.id,
            name="Camp",
            lon=13.0,
            lat=52.0,
            nights_count=1,
            last_stay_at=datetime.now(UTC) - timedelta(hours=96),
        )
        s.add(spot)
        await s.commit()
        return trip_id, spot.public_id


async def _row(account: Account, model, media_id: str):
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        return (await s.execute(select(model).where(model.public_id == media_id))).scalar_one()


async def _upload(authed: httpx.AsyncClient, url: str, content: bytes, mime: str, name: str = "a.jpg") -> dict:
    r = await authed.post(url, files={"file": (name, content, mime)})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.mark.parametrize("kind", ["place", "spot"])
async def test_jpeg_upload_is_stored_clean_upright_downscaled_with_private_metadata(
    authed: httpx.AsyncClient,
    account: Account,
    kind: str,
):
    if kind == "place":
        url, model = f"/places/{await _place(authed)}/media", PlaceMedia
    else:
        url, model = (
            f"/overnight-spots/{(await _spot(authed, account))[1]}/media",
            OvernightSpotMedia,
        )
    media = await _upload(authed, url, _jpeg(), "image/jpeg", "IMG_2026-01-14_Merida.jpg")
    assert media["mime_type"] == "image/jpeg"
    assert media["media_type"] == "image"

    row = await _row(account, model, media["id"])
    assert row.lat == pytest.approx(52.5, abs=1e-4)
    assert row.lon == pytest.approx(13.4, abs=1e-4)
    assert row.taken_at.replace(tzinfo=UTC) == datetime(2026, 1, 14, 13, 30, tzinfo=UTC)
    assert len(row.sha256_original) == 64
    assert Path(row.filename_stored).suffix == ".jpg"

    served = await authed.get(f"/media/{media['id']}/serve")
    assert served.status_code == 200
    assert served.headers["content-type"] == "image/jpeg"
    out = _assert_clean_jpeg(served.content)
    # Orientation 6 on a 4000x3000 landscape: stored upright as portrait, long edge capped.
    assert out.size == (1920, 2560)
    assert row.size_bytes == len(served.content)


async def test_small_image_is_not_upscaled(authed: httpx.AsyncClient):
    media = await _upload(
        authed,
        f"/places/{await _place(authed)}/media",
        _jpeg(640, 480, orientation=None),
        "image/jpeg",
    )
    out = _assert_clean_jpeg((await authed.get(f"/media/{media['id']}/serve")).content)
    assert out.size == (640, 480)


async def test_heic_upload_is_stored_as_jpeg_without_metadata(authed: httpx.AsyncClient, account: Account):
    media = await _upload(
        authed,
        f"/places/{await _place(authed)}/media",
        _heic(),
        "image/heic",
        "photo.heic",
    )
    assert media["mime_type"] == "image/jpeg"
    out = _assert_clean_jpeg((await authed.get(f"/media/{media['id']}/serve")).content)
    assert out.size == (600, 800)  # orientation 6 applied
    row = await _row(account, PlaceMedia, media["id"])
    assert row.lat == pytest.approx(52.5, abs=1e-4)
    assert row.filename_stored.endswith(".jpg")


@pytest.mark.parametrize(("fmt", "mime"), [("PNG", "image/png"), ("WEBP", "image/webp")])
async def test_png_and_webp_uploads_are_stored_as_clean_jpeg(
    authed: httpx.AsyncClient,
    account: Account,
    fmt: str,
    mime: str,
):
    media = await _upload(
        authed,
        f"/places/{await _place(authed)}/media",
        _image(fmt),
        mime,
        f"a.{fmt.lower()}",
    )
    assert media["mime_type"] == "image/jpeg"
    out = _assert_clean_jpeg((await authed.get(f"/media/{media['id']}/serve")).content)
    assert out.size == (300, 200)
    row = await _row(account, PlaceMedia, media["id"])
    assert row.lat == pytest.approx(52.5, abs=1e-4)
    assert row.filename_stored.endswith(".jpg")


async def test_taken_at_falls_back_to_longitude_estimate_without_offset(
    authed: httpx.AsyncClient,
    account: Account,
):
    jpeg = _jpeg(
        64,
        64,
        lat=20.0,
        lon=-90.0,
        date_time_original="2026:01:14 12:00:00",
        offset_time_original=None,
    )
    media = await _upload(authed, f"/places/{await _place(authed)}/media", jpeg, "image/jpeg")
    row = await _row(account, PlaceMedia, media["id"])
    # lon -90 -> UTC-6 -> 12:00 local is 18:00 UTC
    assert row.taken_at.replace(tzinfo=UTC) == datetime(2026, 1, 14, 18, 0, tzinfo=UTC)


async def test_taken_at_and_position_are_null_without_exif(authed: httpx.AsyncClient, account: Account):
    jpeg = _jpeg(64, 64, lat=None, lon=None, date_time_original=None, offset_time_original=None)
    media = await _upload(authed, f"/places/{await _place(authed)}/media", jpeg, "image/jpeg")
    row = await _row(account, PlaceMedia, media["id"])
    assert (row.taken_at, row.lat, row.lon) == (None, None, None)
    assert row.sha256_original is not None


async def test_unreadable_image_is_rejected_and_nothing_is_stored(authed: httpx.AsyncClient, data_dir):
    pid = await _place(authed)
    broken = b"\xff\xd8\xff" + b"\x00" * 64  # JPEG magic, not an image
    r = await authed.post(f"/places/{pid}/media", files={"file": ("a.jpg", broken, "image/jpeg")})
    assert r.status_code == 400, r.text
    assert (await authed.get(f"/places/{pid}/media")).json() == []
    assert [p for p in data_dir.glob("uploads/**/*") if p.is_file()] == []


@pytest.mark.parametrize("kind", ["place", "spot"])
async def test_same_image_twice_in_same_table_is_rejected_without_second_file(
    authed: httpx.AsyncClient,
    account: Account,
    data_dir,
    kind: str,
):
    if kind == "place":
        url = f"/places/{await _place(authed)}/media"
        other_url = f"/places/{await _place(authed)}/media"
    else:
        _, spot = await _spot(authed, account)
        url = other_url = f"/overnight-spots/{spot}/media"
    jpeg = _jpeg(64, 64)
    await _upload(authed, url, jpeg, "image/jpeg", "a.jpg")

    r = await authed.post(other_url, files={"file": ("b.jpg", jpeg, "image/jpeg")})
    assert r.status_code == 409, r.text
    assert len([p for p in (data_dir / "uploads").rglob("*") if p.is_file()]) == 1


async def test_same_image_allowed_on_place_and_overnight_spot(authed: httpx.AsyncClient, account: Account):
    jpeg = _jpeg(64, 64)
    await _upload(authed, f"/places/{await _place(authed)}/media", jpeg, "image/jpeg")
    await _upload(
        authed,
        f"/overnight-spots/{(await _spot(authed, account))[1]}/media",
        jpeg,
        "image/jpeg",
    )


async def test_share_link_never_exposes_position_or_original_filename(
    authed: httpx.AsyncClient,
    client: httpx.AsyncClient,
    account: Account,
):
    trip_id, spot_id = await _spot(authed, account)
    media = await _upload(
        authed,
        f"/overnight-spots/{spot_id}/media",
        _jpeg(64, 64),
        "image/jpeg",
        "super-secret-filename.jpg",
    )
    r = await authed.post(
        "/share-links",
        json={
            "trip_id": trip_id,
            "name": "Privacy",
            "delay_hours": 0,
            "overnight_spot_ids": [spot_id],
        },
    )
    assert r.status_code == 201, r.text
    token = r.json()["token"]

    share = await client.get(f"/share/{token}")
    assert share.status_code == 200
    assert "super-secret-filename" not in share.text
    shared_media = share.json()["overnight_spots"][0]["media"][0]
    assert shared_media["id"] == media["id"]
    assert not {"lat", "lon", "taken_at", "sha256_original", "filename_original"} & shared_media.keys()

    served = await client.get(f"/share/{token}/media/{media['id']}")
    assert served.status_code == 200, served.text
    assert "super-secret-filename" not in str(served.headers)
    _assert_clean_jpeg(served.content)
