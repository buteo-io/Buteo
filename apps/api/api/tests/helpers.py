"""Helpers and fixtures shared by several test modules."""

from __future__ import annotations

import contextlib
import io
import json
import shutil
import subprocess
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pillow_heif
import pytest
import tracker_core
from alembic.config import Config
from PIL import Image
from PIL.TiffImagePlugin import IFDRational
from sqlalchemy import delete, select
from tracker_core.internal.appctx.config import AppConfig
from tracker_core.store.identity_db import (
    GPSDevice,
    IdentitySessionLocal,
    Tenant,
    init_identity_db,
)
from tracker_core.store.models import Device, Entity, OvernightSpot, Trip, User
from tracker_core.store.security import hash_password
from tracker_core.store.tenant_db_manager import tenant_db_manager

from .conftest import Account, _unique_imei


def _cfg(db_path: Path) -> Config:
    root = Path(tracker_core.__file__).resolve().parent
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "alembic" / "core_alembic"))
    cfg.set_main_option("sqlalchemy.url", f"sqlite+aiosqlite:///{db_path}")
    return cfg


async def _provision_no_underscores(
    email: str,
    password: str = "pw1234abcd!!",
) -> Account:
    """Create a user + device pair with no underscores in tenant_id."""
    await init_identity_db()
    tenant_id = f"tenant{uuid.uuid4().hex}"

    from pathlib import Path

    from tracker_core.internal.appctx.config import AppConfig

    if AppConfig.database_type.strip().lower() == "sqlite" and AppConfig.data_dir:
        db_file = Path(AppConfig.data_dir) / f"tnt{tenant_id}.db"
        if db_file.exists():
            with contextlib.suppress(OSError):
                db_file.unlink()

    async with IdentitySessionLocal() as id_s:
        await id_s.execute(delete(Tenant).where(Tenant.tenant_id == tenant_id))
        await id_s.commit()

        tenant = Tenant(
            tenant_id=tenant_id,
            email=email,
            password_hash=hash_password(password),
            database_type="sqlite",
            database_name=f"test_tenant_{tenant_id}.db",
            features=["can_write"],
        )
        id_s.add(tenant)
        await id_s.commit()

    imei = _unique_imei()
    async with tenant_db_manager.get_tenant_session(tenant_id) as s:
        u = User(email=email)
        s.add(u)
        await s.flush()
        ent = Entity(user_id=u.id, type="vehicle", name="Campervan")
        s.add(ent)
        await s.flush()
        d = Device(entity_id=ent.id, imei=imei, name=f"Camper-{imei[-4:]}")
        s.add(d)
        await s.commit()
        await s.refresh(u)
        await s.refresh(d)

    async with IdentitySessionLocal() as id_s:
        gps_device = GPSDevice(
            imei=imei,
            tenant_id=tenant_id,
        )
        id_s.add(gps_device)
        await id_s.commit()

    return Account(
        email=email,
        password=password,
        user_id=u.id,
        device_imei=imei,
        device_id=d.id,
        device_pid=d.public_id,
        tenant_id=tenant_id,
    )


async def _purge_custom(tenant_id: str) -> None:
    await tenant_db_manager.clear_cache()
    async with IdentitySessionLocal() as id_s:
        await id_s.execute(delete(Tenant).where(Tenant.tenant_id == tenant_id))
        await id_s.commit()

    from pathlib import Path

    from tracker_core.internal.appctx.config import AppConfig

    if AppConfig.database_type.strip().lower() == "sqlite" and AppConfig.data_dir:
        db_file = Path(AppConfig.data_dir) / f"tnt{tenant_id}.db"
        if db_file.exists():
            with contextlib.suppress(OSError):
                db_file.unlink()


@pytest.fixture
async def account() -> AsyncIterator[Account]:
    """Custom test account with no underscores in tenant_id."""
    acc = await _provision_no_underscores("alice-media@test.example")
    try:
        yield acc
    finally:
        await _purge_custom(acc.tenant_id)


async def _link(authed: httpx.AsyncClient, account: Account) -> dict:
    r = await authed.post(
        "/trips",
        json={"device_id": str(account.device_pid), "name": "T", "started_at": datetime.now(UTC).isoformat()},
    )
    assert r.status_code == 200, r.text
    r = await authed.post("/share-links", json={"trip_id": r.json()["id"], "name": "L", "delay_hours": 0})
    assert r.status_code == 201, r.text
    return r.json()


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


MOV = (Path(__file__).parent / "fixtures" / "iphone-location.mov").read_bytes()  # at test_trip_photos_api LAT, LON


needs_ffmpeg = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg not installed")


# Container/handler fields ffmpeg reports for any MOV or M4A (language: the track header's
# mandatory code, "und" here); they carry no capture metadata.
STRUCTURAL_TAGS = {"major_brand", "minor_version", "compatible_brands", "handler_name", "vendor_id", "language"}


def _probe_tags(path: Path) -> set[str]:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format_tags:stream_tags", "-of", "json", str(path)],
        check=True,
        capture_output=True,
    ).stdout
    info = json.loads(out)
    tags = set(info["format"].get("tags", {}))
    for stream in info["streams"]:
        tags |= set(stream.get("tags", {}))
    return tags


# Location, creation time and title tags, as voice memos and music files carry them.
M4A = (Path(__file__).parent / "fixtures" / "location.m4a").read_bytes()  # at 52.5, 13.4
MP3 = (Path(__file__).parent / "fixtures" / "tagged.mp3").read_bytes()  # ID3 title and comment
