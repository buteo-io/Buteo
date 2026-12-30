"""place_media.media_type: allow 'audio', as the model and overnight_spot_media do

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-30
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0010"
down_revision: str | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_NAME = "place_media_type_check"


def _set_types(types: str) -> None:
    with op.batch_alter_table("place_media") as batch:
        batch.drop_constraint(_NAME, type_="check")
        batch.create_check_constraint(_NAME, f"media_type IN ({types})")


def upgrade() -> None:
    _set_types("'image', 'video', 'audio'")


def downgrade() -> None:  # fails while audio rows exist, rather than deleting them
    _set_types("'image', 'video'")
