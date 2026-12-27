"""Overnight spot management endpoints."""

from __future__ import annotations

import logging
from datetime import datetime

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import Select, select
from sqlalchemy.ext.asyncio import AsyncSession
from tracker_core.features import Feature
from tracker_core.overnight_service import detect_and_persist_overnights
from tracker_core.store.ids import PrefixUUID
from tracker_core.store.models import (
    Device,
    Entity,
    OvernightSpot,
    OvernightSpotMedia,
    Trip,
    User,
)

from .. import media_utils
from ..deps import current_user, get_db, own_overnight_spot, own_trip, require_feature
from ..limiter import limiter
from ..schemas import MediaOut, UTCModel, media_order, media_out

logger = logging.getLogger(__name__)

router = APIRouter()


class OvernightSpotOut(UTCModel):
    """Overnight spot output schema."""

    id: PrefixUUID
    trip_id: PrefixUUID
    name: str
    notes: str | None
    lon: float
    lat: float
    nights_count: int
    last_stay_at: datetime
    created_at: datetime
    media: list[MediaOut] = Field(default_factory=list)


class OvernightSpotUpdateIn(BaseModel):
    """Overnight spot update input (name and notes only)."""

    name: str = Field(min_length=1, max_length=200)
    notes: str | None = Field(default=None, max_length=2000)


class OvernightSpotDetectOut(UTCModel):
    status: str
    created: int
    updated: int
    last_checked_position_time: datetime | None


def _out(
    spot: OvernightSpot,
    trip_public_id: PrefixUUID,
    media_list: list[OvernightSpotMedia] | None = None,
) -> OvernightSpotOut:
    """Convert OvernightSpot model to output schema."""
    return OvernightSpotOut(
        id=spot.public_id,
        trip_id=trip_public_id,
        name=spot.name,
        notes=spot.notes,
        lon=spot.lon,
        lat=spot.lat,
        nights_count=spot.nights_count,
        last_stay_at=spot.last_stay_at,
        created_at=spot.created_at,
        media=[media_out(m) for m in (media_list or [])],
    )


@router.post(
    "/trips/{trip_id}/overnight-spots/detect",
    response_model=OvernightSpotDetectOut,
)
async def detect_overnight_spots(
    trip_id: PrefixUUID,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """Run overnight spot detection for this trip if new data exists."""
    trip, _ = await own_trip(db, user, trip_id)
    # Read before detecting: a lost race rolls back and expires `user`.
    user_id = user.id
    result = await detect_and_persist_overnights(db, trip, user)
    logger.info(
        "overnight_detect",
        extra={
            "user_id": user_id,
            "trip_id": str(trip_id),
            "status": result.status,
            "created_count": result.created,
            "updated_count": result.updated,
        },
    )
    return OvernightSpotDetectOut(
        status=result.status,
        created=result.created,
        updated=result.updated,
        last_checked_position_time=result.last_checked_position_time,
    )


@router.get("/trips/{trip_id}/overnight-spots", response_model=list[OvernightSpotOut])
async def list_overnight_spots(
    trip_id: PrefixUUID,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """Return all overnight spots for a trip."""
    trip, _ = await own_trip(db, user, trip_id)
    out = await _with_media(
        db,
        select(OvernightSpot, Trip.public_id)
        .join(Trip, Trip.id == OvernightSpot.trip_id)
        .where(OvernightSpot.trip_id == trip.id),
    )
    logger.debug("list_overnight_spots", extra={"user_id": user.id, "trip_id": str(trip_id), "count": len(out)})
    return out


@router.get("/overnight-spots", response_model=list[OvernightSpotOut])
async def list_all_overnight_spots(
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """Every saved overnight spot of every trip the caller owns, most recent stay first.

    Does not run detection: trips never scanned have no spots here.
    """
    out = await _with_media(
        db,
        select(OvernightSpot, Trip.public_id)
        .join(Trip, Trip.id == OvernightSpot.trip_id)
        .join(Device, Device.id == Trip.device_id)
        .join(Entity, Entity.id == Device.entity_id)
        .where(Entity.user_id == user.id)
        .order_by(OvernightSpot.last_stay_at.desc(), OvernightSpot.id.desc()),
    )
    logger.debug("list_all_overnight_spots", extra={"user_id": user.id, "count": len(out)})
    return out


async def _with_media(db: AsyncSession, stmt: Select) -> list[OvernightSpotOut]:
    """Run ``stmt`` (rows of ``(OvernightSpot, trip public_id)``) and attach media with one more query."""
    rows = (await db.execute(stmt)).all()
    spot_ids = [spot.id for spot, _ in rows]
    media_by_spot: dict[int, list[OvernightSpotMedia]] = {}
    if spot_ids:
        media_rows = (
            await db.scalars(
                select(OvernightSpotMedia)
                .where(OvernightSpotMedia.overnight_spot_id.in_(spot_ids))
                .order_by(*media_order(OvernightSpotMedia)),
            )
        ).all()
        for m in media_rows:
            media_by_spot.setdefault(m.overnight_spot_id, []).append(m)
    return [_out(spot, trip_public_id, media_by_spot.get(spot.id)) for spot, trip_public_id in rows]


@router.patch("/overnight-spots/{spot_id}", response_model=OvernightSpotOut)
async def update_overnight_spot(
    spot_id: PrefixUUID,
    body: OvernightSpotUpdateIn,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_feature(Feature.CAN_WRITE)),
):
    """Update overnight spot name and notes. Cannot delete overnight spots."""
    spot, trip_public_id = await own_overnight_spot(db, user, spot_id)
    spot.name = body.name
    spot.notes = body.notes
    await db.commit()
    await db.refresh(spot)

    # Fetch media for the response
    media_stmt = await db.execute(
        select(OvernightSpotMedia)
        .where(OvernightSpotMedia.overnight_spot_id == spot.id)
        .order_by(*media_order(OvernightSpotMedia)),
    )
    media = list(media_stmt.scalars().all())

    logger.info("overnight_spot_update", extra={"user_id": user.id, "spot_id": str(spot_id)})
    return _out(spot, trip_public_id, media)


@router.get(
    "/overnight-spots/{spot_id}/media",
    response_model=list[MediaOut],
)
async def list_overnight_spot_media(
    spot_id: PrefixUUID,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """List all media for an overnight spot."""
    spot, _ = await own_overnight_spot(db, user, spot_id)
    rows = (
        await db.scalars(
            select(OvernightSpotMedia)
            .where(
                OvernightSpotMedia.overnight_spot_id == spot.id,
                OvernightSpotMedia.user_id == user.id,
            )
            .order_by(*media_order(OvernightSpotMedia)),
        )
    ).all()
    return [media_out(m) for m in rows]


@router.post("/overnight-spots/{spot_id}/media", response_model=MediaOut)
@limiter.limit("60/minute;600/hour")  # same as place media
async def upload_overnight_spot_media(
    request: Request,
    spot_id: PrefixUUID,
    file: UploadFile = File(...),
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_feature(Feature.CAN_WRITE)),
):
    """Upload media (image/video) to an overnight spot."""
    spot, _ = await own_overnight_spot(db, user, spot_id)
    m = OvernightSpotMedia(
        overnight_spot_id=spot.id,
        user_id=user.id,
        **await media_utils.save(spot, file),
    )
    await media_utils.commit_new(db, spot, m)
    logger.info(
        "overnight_spot_media_upload",
        extra={"user_id": user.id, "spot_id": str(spot_id), "media_id": str(m.public_id)},
    )
    return media_out(m)


@router.delete("/overnight-spots/{spot_id}/media/{media_id}", status_code=204)
async def delete_overnight_spot_media(
    spot_id: PrefixUUID,
    media_id: PrefixUUID,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_feature(Feature.CAN_WRITE)),
):
    """Delete a media item from an overnight spot."""
    spot, _ = await own_overnight_spot(db, user, spot_id)
    m = await db.scalar(
        select(OvernightSpotMedia).where(
            OvernightSpotMedia.public_id == media_id,
            OvernightSpotMedia.overnight_spot_id == spot.id,
            OvernightSpotMedia.user_id == user.id,
        ),
    )
    if not m:
        raise HTTPException(404, "media not found")

    await db.delete(m)
    await db.commit()
    media_utils.delete(spot, m)
    logger.info(
        "overnight_spot_media_delete",
        extra={"user_id": user.id, "spot_id": str(spot_id), "media_id": str(media_id)},
    )
