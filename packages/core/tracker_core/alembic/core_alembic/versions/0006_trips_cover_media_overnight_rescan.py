"""add cover photo to trips; rescan Overnight spots with the wider radius

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-23
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("trips") as batch:
        batch.add_column(sa.Column("cover_media_id", sa.String(length=40), nullable=True))
    # OVERNIGHT_RADIUS_M grew to 250 m: closed trips rescan on their next open.
    op.execute("UPDATE trips SET overnights_last_checked_position_time = NULL, overnights_detected_at = NULL")


def downgrade() -> None:
    with op.batch_alter_table("trips") as batch:
        batch.drop_column("cover_media_id")
