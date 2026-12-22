"""``manage media-backfill``: clean media stored before upload cleaning existed (ADR 0001).

A row without ``sha256_original`` is legacy. Its file is cleaned like a new upload into a new
file, the row is switched to it in one commit, and only then is the legacy file removed, so a
row never points at a missing or partial file. Rows are never deleted. Audio is not cleaned.
"""

from __future__ import annotations

import logging
from collections import Counter
from collections.abc import Callable

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from tracker_core.store.models import (
    OvernightSpot,
    OvernightSpotMedia,
    Place,
    PlaceMedia,
)
from tracker_core.store.tenant_db_manager import tenant_db_manager

from . import media_utils

logger = logging.getLogger(__name__)

_TABLES = (
    (PlaceMedia, Place, PlaceMedia.place_id),
    (OvernightSpotMedia, OvernightSpot, OvernightSpotMedia.overnight_spot_id),
)
# A cleaned duplicate keeps a null hash, so its file name marks it as cleaned for later runs.
DUPLICATE_MARK = ".duplicate"


async def backfill(tenant_id: str, echo: Callable[[str], None]) -> Counter[str]:
    """Clean every legacy image and video of ``tenant_id``; count ``processed`` / ``duplicate`` / ``failed``."""
    counts: Counter[str] = Counter(processed=0, duplicate=0, failed=0)
    for model, owner_model, fk in _TABLES:
        async with tenant_db_manager.get_tenant_session(tenant_id) as db:
            ids = (
                await db.scalars(
                    select(model.id)
                    .where(
                        model.sha256_original.is_(None),
                        model.media_type.in_(("image", "video")),
                    )
                    .order_by(model.id)  # the earlier of two duplicates keeps the hash
                )
            ).all()
        for media_id in ids:
            # One session per row: a failed commit must not expire the rows still to come.
            async with tenant_db_manager.get_tenant_session(tenant_id) as db:
                row = (
                    await db.execute(
                        select(model, owner_model).join(owner_model, owner_model.id == fk).where(model.id == media_id)
                    )
                ).one_or_none()
                if row is None:  # deleted through the API since the listing
                    continue
                media, owner = row
                public_id = media.public_id
                try:
                    status = await _backfill_one(db, model, owner, media)
                except Exception as exc:
                    await db.rollback()
                    logger.exception(
                        "media_backfill_failed",
                        extra={"tenant_id": tenant_id, "media_id": public_id},
                    )
                    echo(f"failed {public_id}: {exc}")
                    status = "failed"
            counts[status] += 1
            if status == "duplicate":
                echo(f"duplicate {public_id}: same file as an earlier upload, hash left empty")
    return counts


async def _backfill_one(db: AsyncSession, model, owner, media) -> str:
    if f"{DUPLICATE_MARK}." in media.filename_stored:
        return "duplicate"
    legacy = media_utils.path(owner, media)
    fields = await media_utils.clean_stored(owner, media)
    cleaned = media_utils.path(owner, media).with_name(fields["filename_stored"])
    try:
        clash = await db.scalar(
            select(model.id).where(
                model.user_id == media.user_id,
                model.sha256_original == fields["sha256_original"],
            )
        )
        if clash:
            # Unique per user and table: the duplicate is cleaned all the same, its name marks it.
            fields["sha256_original"] = None
            marked = cleaned.with_name(f"{cleaned.stem}{DUPLICATE_MARK}{cleaned.suffix}")
            cleaned = cleaned.rename(marked)
            fields["filename_stored"] = marked.name
        for k, v in fields.items():
            setattr(media, k, v)
        await db.commit()
    except Exception:  # not BaseException: cancelled after COMMIT, an orphan file beats a missing one
        cleaned.unlink(missing_ok=True)
        raise
    try:
        legacy.unlink(missing_ok=True)
        media_utils.thumb_path(legacy).unlink(missing_ok=True)  # made before backfill; the row moved on
    except OSError:
        # shortcut: the row is already switched, so later runs won't retry; remove the file by hand.
        logger.exception("media_backfill_legacy_unlink_failed", extra={"path": str(legacy)})
    return "duplicate" if clash else "processed"
