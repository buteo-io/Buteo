"""Shared Pydantic response schemas used across routers."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, model_validator
from sqlalchemy import ColumnElement, func
from tracker_core.store.ids import PrefixUUID
from tracker_core.store.models import OvernightSpotMedia, PlaceMedia
from tracker_core.timeutil import as_utc

# UI languages of the web app; keep in sync with apps/web/src/locales.
Language = Literal["en", "de"]


class UTCModel(BaseModel):
    """Base model that ensures all datetime fields are serialised with UTC tzinfo.

    SQLite + aiosqlite returns naive datetimes even for ``DateTime(timezone=True)``
    columns. Without this fix JS receives strings like ``"2026-05-10T22:30:00"``
    which are interpreted as *local* time, causing a ±offset-hour display error.
    """

    @model_validator(mode="after")
    def _stamp_utc(self) -> UTCModel:
        for field in self.__class__.model_fields:
            v = getattr(self, field)
            if isinstance(v, datetime):
                setattr(self, field, as_utc(v))
        return self


class PositionOut(UTCModel):
    """Wire shape for a single GPS fix.

    Uses ``from_attributes`` so we can build it directly from a SQLAlchemy
    ``Position`` row via ``PositionOut.model_validate(row)``.
    """

    model_config = ConfigDict(from_attributes=True)

    id: int
    time_id: datetime
    lon: float
    lat: float
    altitude: float | None = None
    speed: float | None = None
    satellites: int | None = None


class MediaOut(UTCModel):
    """Owner-side media item of a place or overnight spot."""

    id: PrefixUUID
    filename_original: str
    media_type: str
    mime_type: str
    size_bytes: int
    created_at: str
    taken_at: datetime | None = None  # Capture time; owner-only, never in public share schemas


def media_order(model: type[PlaceMedia] | type[OvernightSpotMedia]) -> tuple[ColumnElement, ...]:
    """Owner media order: Capture time, else upload time, oldest first."""
    return func.coalesce(model.taken_at, model.created_at), model.id


def media_out(m: PlaceMedia | OvernightSpotMedia) -> MediaOut:
    return MediaOut(
        id=m.public_id,
        filename_original=m.filename_original,
        media_type=m.media_type,
        mime_type=m.mime_type,
        size_bytes=m.size_bytes,
        created_at=m.created_at.isoformat(),
        taken_at=m.taken_at,
    )
