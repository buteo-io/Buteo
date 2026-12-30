"""Media cleaning: read private metadata, then store a metadata-free copy.

Images are re-encoded as JPEG; videos and audio are re-wrapped by ffmpeg without re-encoding.
Used by ``media_utils.save`` for every upload (ADR 0001): only the
cleaned file is stored, so Capture time, position and the original's hash
are read here before the original is dropped.
"""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import math
import re
import subprocess
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import anyio
import pillow_heif
from PIL import ExifTags, Image, ImageOps
from tracker_core.timeutil import solar_offset
from tracker_core.towns import nearest_town

pillow_heif.register_heif_opener()

MAX_LONG_EDGE = 2560
THUMB_LONG_EDGE = 256
JPEG_QUALITY = 85
FFMPEG_TIMEOUT_S = 300  # stream copy of a max-size video takes seconds

_DATETIME_ORIGINAL = 0x9003
_OFFSET_TIME_ORIGINAL = 0x9011
_SUBSEC_TIME_ORIGINAL = 0x9291
_EXIF_FORMAT = "%Y:%m:%d %H:%M:%S%z"


class UnreadableImageError(ValueError):
    """The upload could not be decoded as an image."""


@dataclass(slots=True)
class CleanedImage:
    data: bytes
    sha256_original: str
    taken_at: datetime | None
    taken_on: date | None  # local calendar date of the EXIF wall-clock time, for the Default name
    lat: float | None
    lon: float | None


def _dms_to_decimal(dms, ref: str) -> float:
    degrees, minutes, seconds = (float(v) for v in dms)
    value = degrees + minutes / 60 + seconds / 3600
    return -value if ref in ("S", "W") else value


def _read_gps(exif: Image.Exif) -> tuple[float | None, float | None]:
    gps = exif.get_ifd(ExifTags.IFD.GPSInfo)
    try:
        lat = _dms_to_decimal(gps[ExifTags.GPS.GPSLatitude], gps[ExifTags.GPS.GPSLatitudeRef])
        lon = _dms_to_decimal(gps[ExifTags.GPS.GPSLongitude], gps[ExifTags.GPS.GPSLongitudeRef])
    except (KeyError, TypeError, ValueError, ZeroDivisionError):
        return None, None
    if not (math.isfinite(lat) and math.isfinite(lon)):  # zero-denominator rationals give NaN
        return None, None
    return lat, lon


def capture_time(
    wall: str | None, offset: str | None, subsec: str | None, lat: float | None, lon: float | None
) -> datetime | None:
    """Capture time in UTC from the raw EXIF ``DateTimeOriginal``, ``OffsetTimeOriginal`` and
    ``SubSecTimeOriginal``: EXIF offset, else the nearest Town's zone, else the lon/15 estimate, else None.

    Sub-seconds keep burst photos taken in the same second apart for duplicate detection.
    """
    wall, offset, subsec = ((v or "").strip("\x00 ") for v in (wall, offset, subsec))
    sub = timedelta(microseconds=int(subsec[:6].ljust(6, "0"))) if subsec.isdecimal() else timedelta()
    with contextlib.suppress(ValueError):
        return datetime.strptime(wall + offset, _EXIF_FORMAT).astimezone(UTC) + sub
    if lat is None or lon is None:
        return None
    try:
        wall_as_utc = datetime.strptime(wall + "+00:00", _EXIF_FORMAT) + sub
    except ValueError:
        return None
    town = nearest_town(lat, lon)
    if town:
        with contextlib.suppress(ZoneInfoNotFoundError, ValueError):  # bad zone name in the data: estimate instead
            return wall_as_utc.replace(tzinfo=ZoneInfo(town.tz)).astimezone(UTC)
    return wall_as_utc - solar_offset(lon)  # same estimate as overnight detection


def _read_taken_at(exif: Image.Exif, lat: float | None, lon: float | None) -> datetime | None:
    exif_ifd = exif.get_ifd(ExifTags.IFD.Exif)
    tags = (_DATETIME_ORIGINAL, _OFFSET_TIME_ORIGINAL, _SUBSEC_TIME_ORIGINAL)
    return capture_time(*(None if exif_ifd.get(t) is None else str(exif_ifd[t]) for t in tags), lat, lon)


def capture_date(wall: str | None) -> date | None:
    """Local calendar date of the raw EXIF ``DateTimeOriginal``, for the Default name."""
    try:
        return datetime.strptime((wall or "").strip("\x00 "), "%Y:%m:%d %H:%M:%S").date()
    except ValueError:
        return None


def _read_taken_on(exif: Image.Exif) -> date | None:
    return capture_date(str(exif.get_ifd(ExifTags.IFD.Exif).get(_DATETIME_ORIGINAL, "")))


class UnreadableVideoError(ValueError):
    """ffmpeg could not read or re-wrap the upload."""


class FfmpegMissingError(RuntimeError):
    """ffmpeg/ffprobe is not installed on the server."""


_ISO6709 = re.compile(r"([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)")


def _video_position(tags: dict[str, str]) -> tuple[float | None, float | None]:
    raw = tags.get("com.apple.quicktime.location.ISO6709") or tags.get("location") or ""
    m = _ISO6709.match(raw)
    if not m:
        return None, None
    lat, lon = float(m[1]), float(m[2])
    return (lat, lon) if abs(lat) <= 90 and abs(lon) <= 180 else (None, None)


def _video_taken_at(tags: dict[str, str]) -> datetime | None:
    """Apple's creation date (local + offset), else the container's ``creation_time`` (UTC).

    Dates before 2000 are tool defaults (1970/1904 epochs), not Capture times: a null
    ``taken_at`` falls back to the upload time, so such a video is not shown at once.
    """
    for key in ("com.apple.quicktime.creationdate", "creation_time"):
        with contextlib.suppress(KeyError, ValueError):
            t = datetime.fromisoformat(tags[key])
            t = (t if t.tzinfo else t.replace(tzinfo=UTC)).astimezone(UTC)
            if t.year >= 2000:
                return t
    return None


async def _run(cmd: list[str]) -> bytes:
    """Run ffmpeg/ffprobe, return stdout. Raises ``FfmpegMissingError`` / ``UnreadableVideoError``."""
    try:
        with anyio.fail_after(FFMPEG_TIMEOUT_S):  # a crafted file must not hang a worker
            return (await anyio.run_process(cmd)).stdout
    except FileNotFoundError as exc:
        raise FfmpegMissingError(str(exc)) from exc
    except subprocess.CalledProcessError as exc:
        raise UnreadableVideoError(exc.stderr.decode(errors="replace")) from exc
    except TimeoutError as exc:
        raise UnreadableVideoError(str(exc)) from exc


async def probe_video(src: Path) -> tuple[datetime | None, float | None, float | None]:
    """Read ``(taken_at, lat, lon)`` from ``src``. Raises ``FfmpegMissingError`` / ``UnreadableVideoError``."""
    out = await _run(["ffprobe", "-v", "error", "-show_entries", "format_tags", "-of", "json", str(src)])
    try:
        tags = json.loads(out).get("format", {}).get("tags", {})
    except ValueError as exc:
        raise UnreadableVideoError(str(exc)) from exc
    lat, lon = _video_position(tags)
    return _video_taken_at(tags), lat, lon


async def clean_video(
    src: Path, dest: Path, *, audio_only: bool = False
) -> tuple[datetime | None, float | None, float | None]:
    """Read Capture time and position from ``src``, write it to ``dest`` without metadata.

    Re-wraps with ``-c copy`` (no re-encode), keeping all video and audio streams
    (only audio streams with ``audio_only``, so cover art is dropped too); data streams
    (iPhone timed-metadata tracks) and chapters are dropped. Returns
    ``(taken_at, lat, lon)``. Raises ``FfmpegMissingError`` / ``UnreadableVideoError``.
    """
    meta = await probe_video(src)
    streams = ["-map", "0:a"] if audio_only else ["-map", "0:v", "-map", "0:a?"]
    # bitexact: no "encoder" tag; the output format follows dest's extension
    rewrap = [*streams, "-map_metadata", "-1", "-map_chapters", "-1", "-c", "copy"]
    await _run(["ffmpeg", "-nostdin", "-v", "error", "-i", str(src), *rewrap, "-fflags", "+bitexact", str(dest)])
    return meta


def _to_jpeg(img: Image.Image, long_edge: int) -> bytes:
    """Upright, metadata-free JPEG of ``img``, downscaled to ``long_edge`` (never upscaled)."""
    img = ImageOps.exif_transpose(img).convert("RGB")
    img.thumbnail((long_edge, long_edge), Image.Resampling.LANCZOS)  # never upscales
    img.info.clear()  # Pillow carries XMP/ICC from info into the JPEG otherwise
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=JPEG_QUALITY)
    return buf.getvalue()


def make_thumbnail(src: Path) -> bytes:
    """Small metadata-free JPEG of the stored image at ``src``.

    CPU-bound: run it on a worker thread. Raises ``UnreadableImageError``, also when ``src`` is missing.
    """
    try:
        with Image.open(src) as img:
            img.draft("RGB", (THUMB_LONG_EDGE, THUMB_LONG_EDGE))  # JPEG only: decode at reduced scale
            return _to_jpeg(img, THUMB_LONG_EDGE)
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as exc:
        raise UnreadableImageError(str(exc)) from exc


def clean_image(original: bytes) -> CleanedImage:
    """Read metadata and hash ``original``, return it as a cleaned JPEG.

    CPU-bound: run it on a worker thread. Raises ``UnreadableImageError``.
    """
    try:
        img = Image.open(io.BytesIO(original))
        img.draft("RGB", (MAX_LONG_EDGE, MAX_LONG_EDGE))  # JPEG only: decode at reduced scale, saves RAM
        img.load()
        exif = img.getexif()
        lat, lon = _read_gps(exif)
        taken_at = _read_taken_at(exif, lat, lon)
        taken_on = _read_taken_on(exif)
        data = _to_jpeg(img, MAX_LONG_EDGE)
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as exc:
        raise UnreadableImageError(str(exc)) from exc
    return CleanedImage(
        data=data,
        sha256_original=hashlib.sha256(original).hexdigest(),
        taken_at=taken_at,
        taken_on=taken_on,
        lat=lat,
        lon=lon,
    )
