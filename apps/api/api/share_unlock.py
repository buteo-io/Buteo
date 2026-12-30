"""Password unlock cookie for public Share links (HMAC-signed, bound to the password hash)."""

from __future__ import annotations

import hashlib
import hmac
from datetime import UTC, datetime, timedelta

import anyio
from fastapi import HTTPException, Request, Response, status
from tracker_core.internal.appctx.config import AppConfig
from tracker_core.store.models import ShareLink
from tracker_core.store.security import verify_password

_UNLOCK_TTL = timedelta(days=7)


def _unlock_cookie_name(link: ShareLink) -> str:
    return f"share_unlock_{link.public_id}"


def _sign(link: ShareLink, timestamp_seconds: int) -> str:
    # Bound to the password hash so changing the password voids old cookies.
    payload = f"{link.public_id}:{timestamp_seconds}:{link.password_hash}"
    return hmac.new(AppConfig.jwt_secret.encode(), payload.encode(), hashlib.sha256).hexdigest()


def _verify_unlock_cookie_value(link: ShareLink, cookie_value: str) -> bool:
    try:
        cookie_parts = cookie_value.split(":")
        if len(cookie_parts) != 2:
            return False
        timestamp_string, signature_hex = cookie_parts
        timestamp_seconds = int(timestamp_string)
        if datetime.now(UTC).timestamp() > timestamp_seconds:
            return False
        return hmac.compare_digest(signature_hex, _sign(link, timestamp_seconds))
    except Exception:
        return False


async def unlock(link: ShareLink, password: str, response: Response) -> None:
    """Check ``password`` and set the unlock cookie on ``response``; 401 if wrong."""
    # bcrypt in a thread, off the event loop.
    if link.password_hash is None or not await anyio.to_thread.run_sync(verify_password, password, link.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Incorrect password")
    timestamp_seconds = int((datetime.now(UTC) + _UNLOCK_TTL).timestamp())
    response.set_cookie(
        key=_unlock_cookie_name(link),
        value=f"{timestamp_seconds}:{_sign(link, timestamp_seconds)}",
        max_age=int(_UNLOCK_TTL.total_seconds()),
        httponly=True,
        secure=AppConfig.auth_cookie_secure and not AppConfig.dev_insecure_cookies,
        samesite="lax",
        path="/",
    )


def check_unlocked(link: ShareLink, request: Request) -> None:
    """401 ``PASSWORD_REQUIRED`` unless ``link`` has no password or ``request`` carries a valid unlock cookie."""
    if link.password_hash is None:
        return
    cookie_value = request.cookies.get(_unlock_cookie_name(link))
    if not cookie_value or not _verify_unlock_cookie_value(link, cookie_value):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="PASSWORD_REQUIRED")
