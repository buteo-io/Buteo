"""Device GPX export."""

from __future__ import annotations

import logging
import re
from datetime import datetime
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from tracker_core import analytics
from tracker_core.queries import positions_in_window_capped
from tracker_core.store.ids import PrefixUUID
from tracker_core.store.models import User

from ..deps import current_user, get_db
from ..ownership import own_device

logger = logging.getLogger(__name__)

router = APIRouter()


# Allow only printable ASCII letters/digits/dash/underscore/dot/space in the
# fallback `filename=` token; everything else (CR/LF, quotes, semicolons,
# non-ASCII) goes through the percent-encoded `filename*=` per RFC 5987.
# Without this, a device name like `Camper "01"\r\nX-Inject: hi` would let
# the user inject arbitrary response headers (Content-Disposition is a
# user-controlled string today since `tracker_core.cli.manage --name` accepts anything).
_FILENAME_ASCII_SAFE = re.compile(r"[^A-Za-z0-9._\- ]+")


def attachment_headers(name: str, fmt: str) -> dict:
    """Build a header-safe ``Content-Disposition`` for a download.

    Two parameters per RFC 6266 / RFC 5987:
        filename=  ASCII-safe fallback for legacy clients
        filename*= UTF-8 percent-encoded copy for modern clients
    """
    cleaned_name = re.sub(r"\s+", "_", name)
    raw = f"{cleaned_name}.{fmt}"
    ascii_fallback = _FILENAME_ASCII_SAFE.sub("_", raw).strip() or f"export.{fmt}"
    encoded = quote(raw, safe="")
    return {
        "Content-Disposition": (f"attachment; filename=\"{ascii_fallback}\"; filename*=UTF-8''{encoded}"),
    }


@router.get("/devices/{device_id}/export.gpx")
async def export_gpx(
    device_id: PrefixUUID,
    from_: datetime | None = Query(default=None, alias="from"),
    to: datetime | None = Query(default=None),
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """Serialise the window's positions as a GPX attachment."""
    d = await own_device(db, user, device_id)
    pts = await positions_in_window_capped(db, d.id, from_, to)
    logger.info("export_gpx", extra={"user_id": user.id, "device_id": str(device_id), "points": len(pts)})
    return StreamingResponse(
        analytics.to_gpx(pts, name=d.name),
        media_type="application/gpx+xml",
        headers=attachment_headers(d.name, "gpx"),
    )
