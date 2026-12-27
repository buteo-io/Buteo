"""trip_summaries: stored distance, moving time and simplified track per Trip

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-27
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # No backfill: summaries are computed on first read.
    op.create_table(
        "trip_summaries",
        sa.Column("trip_id", sa.Integer(), sa.ForeignKey("trips.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("distance_km", sa.Float(), nullable=False),
        sa.Column("moving_s", sa.Integer(), nullable=False),
        sa.Column("track", sa.JSON(), nullable=False),
        sa.Column("fingerprint", sa.String(length=200), nullable=False),
        sa.Column("computed_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("trip_summaries")
