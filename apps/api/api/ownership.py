"""Ownership lookup helpers.

All endpoints address resources by their public UUID (``public_id``). These
helpers resolve the row, assert the requesting user owns it, and return the
ORM object — or raise 404 (never 403, to avoid leaking existence).
"""

from __future__ import annotations

import uuid

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from tracker_core.store.ids import PrefixUUID
from tracker_core.store.models import (
    Device,
    Entity,
    OvernightSpot,
    OvernightSpotMedia,
    Place,
    PlaceMedia,
    ShareLink,
    Trip,
    User,
    share_link_overnight_spots,
    share_link_places,
)

from .media_utils import Media, MediaOwner


def _as_prefixed_id(value: PrefixUUID | str, prefix: str) -> str | None:
    val_str = str(value)
    to_validate = val_str
    if len(val_str) > 36 and val_str[:3] == prefix:
        to_validate = val_str[3:]
    try:
        uuid.UUID(to_validate)
        if not val_str.startswith(prefix):
            val_str = f"{prefix}{val_str}"
        return val_str
    except (TypeError, ValueError):
        return None


def _not_found(kind: str) -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, f"{kind} not found")


async def own_device(
    db: AsyncSession,
    user: User,
    device_pid: PrefixUUID | str,
) -> Device:
    pid = _as_prefixed_id(device_pid, "dev")
    if pid is None:
        raise _not_found("device")
    d = await db.scalar(
        select(Device).join(Device.entity).where(Device.public_id == pid, Entity.user_id == user.id),
    )
    if not d or d.revoked_at is not None:
        raise _not_found("device")
    return d


async def own_place(db: AsyncSession, user: User, place_pid: PrefixUUID | str) -> Place:
    pid = _as_prefixed_id(place_pid, "plc")
    if pid is None:
        raise _not_found("place")
    p = await db.scalar(select(Place).where(Place.public_id == pid))
    if not p or p.user_id != user.id:
        raise _not_found("place")
    return p


async def own_trip(
    db: AsyncSession,
    user: User,
    trip_pid: PrefixUUID | str,
) -> tuple[Trip, Device]:
    pid = _as_prefixed_id(trip_pid, "trp")
    if pid is None:
        raise _not_found("trip")
    # Fetch Trip and Device in a single joint query
    result = await db.execute(
        select(Trip, Device)
        .join(Device, Device.id == Trip.device_id)
        .join(Entity, Entity.id == Device.entity_id)
        .where(Trip.public_id == pid, Entity.user_id == user.id),
    )
    row = result.first()
    if not row:
        raise _not_found("trip")
    return row[0], row[1]


async def own_overnight_spot(
    db: AsyncSession,
    user: User,
    spot_id: PrefixUUID,
) -> tuple[OvernightSpot, PrefixUUID]:
    """Fetch overnight spot and its trip public id; ownership via trip -> device -> user."""
    row = (
        await db.execute(
            select(OvernightSpot, Trip.public_id)
            .join(Trip, Trip.id == OvernightSpot.trip_id)
            .join(Device, Device.id == Trip.device_id)
            .join(Entity, Entity.id == Device.entity_id)
            .where(OvernightSpot.public_id == spot_id, Entity.user_id == user.id),
        )
    ).first()
    if row is None:
        raise _not_found("overnight spot")
    return row


async def own_share_link(db: AsyncSession, user: User, link_id: PrefixUUID) -> ShareLink:
    """Fetch a share link (with ``trip`` loaded) owned by ``user``.

    Unlike the other helpers this answers 403 for a foreign link (pinned API behaviour).
    """
    link = await db.scalar(
        select(ShareLink).options(selectinload(ShareLink.trip)).where(ShareLink.public_id == link_id)
    )
    if not link:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Share link not found")
    if link.user_id != user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN)
    return link


async def own_media(
    db: AsyncSession,
    user: User,
    media_id: PrefixUUID,
) -> tuple[Media, MediaOwner]:
    """Fetch a place or overnight-spot media row owned by ``user`` and its owner."""
    m, owner = await resolve_media_owner(db, media_id, user_id=user.id)
    if m is None:
        raise _not_found("media")
    if owner is None:
        raise _not_found("place" if isinstance(m, PlaceMedia) else "overnight spot")
    return m, owner


async def resolve_media_owner(
    db: AsyncSession,
    media_id: PrefixUUID,
    *,
    user_id: int | None = None,
    share_link_id: int | None = None,
) -> tuple[Media | None, MediaOwner | None]:
    """Find a media row and its place / overnight spot, place first.

    Scope with ``user_id`` (media must belong to that user) and/or
    ``share_link_id`` (owner must be attached to that share link).
    Returns ``(None, None)`` if no media matches; ``(media, None)`` if the
    media exists but its owner is missing or out of scope.
    """
    pm_stmt = select(PlaceMedia).where(PlaceMedia.public_id == media_id)
    if user_id is not None:
        pm_stmt = pm_stmt.where(PlaceMedia.user_id == user_id)
    pm = await db.scalar(pm_stmt)
    if pm:
        place_stmt = select(Place).where(Place.id == pm.place_id)
        if share_link_id is not None:
            place_stmt = place_stmt.join(share_link_places, share_link_places.c.place_id == Place.id).where(
                share_link_places.c.share_link_id == share_link_id
            )
        place = await db.scalar(place_stmt)
        if place:
            return pm, place

    sm_stmt = select(OvernightSpotMedia).where(OvernightSpotMedia.public_id == media_id)
    if user_id is not None:
        sm_stmt = sm_stmt.where(OvernightSpotMedia.user_id == user_id)
    sm = await db.scalar(sm_stmt)
    if not sm:
        return None, None
    spot_stmt = select(OvernightSpot).where(OvernightSpot.id == sm.overnight_spot_id)
    if share_link_id is not None:
        spot_stmt = spot_stmt.join(
            share_link_overnight_spots,
            share_link_overnight_spots.c.overnight_spot_id == OvernightSpot.id,
        ).where(share_link_overnight_spots.c.share_link_id == share_link_id)
    return sm, await db.scalar(spot_stmt)
