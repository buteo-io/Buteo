"""Position endpoints for owned devices.

Writes come in through the ingest TCP server (``ingest.server``), not HTTP.
The API only reads fixes and deletes single bad ones.
"""

from __future__ import annotations

import logging
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from tracker_core.features import Feature
from tracker_core.queries import latest_position, positions_in_window
from tracker_core.store.ids import PrefixUUID
from tracker_core.store.models import Position, User

from ..deps import current_user, get_db, require_feature
from ..ownership import own_device
from ..schemas import PositionOut

logger = logging.getLogger(__name__)

router = APIRouter()


@router.get("/devices/{device_id}/positions/latest", response_model=PositionOut | None)
async def latest(
    device_id: PrefixUUID,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """Return the most recent fix for ``device_id``, or ``null`` if none yet.

    404 if the device is unknown or owned by somebody else.
    """
    d = await own_device(db, user, device_id)
    p = await latest_position(db, d.id)
    logger.info("latest_position", extra={"user_id": user.id, "device_id": str(device_id), "found": p is not None})
    return PositionOut.model_validate(p) if p else None


@router.get("/devices/{device_id}/positions", response_model=list[PositionOut])
async def history(
    device_id: PrefixUUID,
    from_: datetime | None = Query(default=None, alias="from"),
    to: datetime | None = Query(default=None),
    limit: int = Query(default=5000, le=50000),
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """Return positions for ``device_id`` in chronological order.

    Query params:
        from: inclusive lower bound (ISO-8601). Omit for "since forever".
        to:   inclusive upper bound.
        limit: max rows (cap 50 000) to protect the client from huge payloads.
    """
    d = await own_device(db, user, device_id)
    rows = await positions_in_window(db, d.id, from_, to, limit=limit)
    logger.info("list_positions", extra={"user_id": user.id, "device_id": str(device_id), "count": len(rows)})
    return [PositionOut.model_validate(p) for p in rows]


@router.delete("/devices/{device_id}/positions/{position_id}", status_code=204)
async def delete_position(
    device_id: PrefixUUID,
    position_id: int,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_feature(Feature.CAN_WRITE)),
):
    """Delete one fix, e.g. a GPS outlier. 404 unless it belongs to an owned device."""
    d = await own_device(db, user, device_id)
    p = await db.get(Position, position_id)
    if p is None or p.device_id != d.id:
        raise HTTPException(status_code=404, detail="position not found")
    await db.delete(p)
    await db.commit()
    logger.info(
        "delete_position user_id=%s device_id=%s position_id=%s",
        user.id,
        device_id,
        position_id,
    )
