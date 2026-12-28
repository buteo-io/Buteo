"""Account language (GET/PATCH /me) and the language a Share link shows its page in."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import httpx
import pytest
from alembic import command

from . import test_public_share_media as _share_media
from .conftest import Account
from .test_share_link_migration import _cfg
from .test_share_links_api import _link

account = _share_media.account  # tenant id without underscores, so share tokens resolve


async def _set_account_language(authed: httpx.AsyncClient, language: str | None) -> None:
    r = await authed.patch("/me", json={"language": language})
    assert r.status_code == 200, r.text
    assert r.json()["language"] == language


@pytest.mark.asyncio
async def test_account_language_is_unset_until_chosen(authed: httpx.AsyncClient, account: Account):
    assert (await authed.get("/me")).json()["language"] is None

    await _set_account_language(authed, "de")
    assert (await authed.get("/me")).json()["language"] == "de"

    assert (await authed.patch("/me", json={"language": "fr"})).status_code == 422
    assert (await authed.patch("/me", json={"email": "x@y.z"})).status_code == 422

    await _set_account_language(authed, None)
    assert (await authed.get("/me")).json()["language"] is None


@pytest.mark.asyncio
async def test_share_page_language_defaults_to_the_account(authed: httpx.AsyncClient, account: Account):
    link = await _link(authed, account)
    assert link["language"] is None

    async def shown() -> tuple[str | None, str | None]:
        public = await authed.get(f"/share/{link['token']}")
        preview = await authed.get(f"/share-links/{link['id']}/preview")
        return public.json()["language"], preview.json()["language"]

    assert await shown() == (None, None)  # nothing chosen: the viewer's browser decides
    await _set_account_language(authed, "de")
    assert await shown() == ("de", "de")

    r = await authed.patch(f"/share-links/{link['id']}", json={"language": "en"})
    assert (r.status_code, r.json()["language"]) == (200, "en")
    assert await shown() == ("en", "en")

    assert (await authed.patch(f"/share-links/{link['id']}", json={"language": "fr"})).status_code == 422

    r = await authed.patch(f"/share-links/{link['id']}", json={"language": None})
    assert r.json()["language"] is None
    assert await shown() == ("de", "de")


def test_language_columns_up_and_down(tmp_path: Path) -> None:
    db_path = tmp_path / "tenant.db"
    cfg = _cfg(db_path)

    def columns(table: str) -> set[str]:
        with sqlite3.connect(db_path) as conn:
            return {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}

    command.upgrade(cfg, "head")
    assert "language" in columns("users")
    assert "language" in columns("share_links")

    command.downgrade(cfg, "0008")
    assert "language" not in columns("users")
    assert "language" not in columns("share_links")
