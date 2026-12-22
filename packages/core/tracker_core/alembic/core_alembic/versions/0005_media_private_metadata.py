"""add private capture metadata columns to media tables

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-22
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("place_media", "overnight_spot_media")


def upgrade() -> None:
    for table in _TABLES:
        with op.batch_alter_table(table) as batch:
            batch.add_column(sa.Column("taken_at", sa.DateTime(timezone=True), nullable=True))
            batch.add_column(sa.Column("lat", sa.Float(), nullable=True))
            batch.add_column(sa.Column("lon", sa.Float(), nullable=True))
            batch.add_column(sa.Column("sha256_original", sa.String(length=64), nullable=True))
        op.create_index(
            f"ux_{table}_user_sha256",
            table,
            ["user_id", "sha256_original"],
            unique=True,
            postgresql_where=sa.text("sha256_original IS NOT NULL"),
            sqlite_where=sa.text("sha256_original IS NOT NULL"),
        )


def downgrade() -> None:
    for table in _TABLES:
        op.drop_index(f"ux_{table}_user_sha256", table_name=table)
        with op.batch_alter_table(table) as batch:
            batch.drop_column("sha256_original")
            batch.drop_column("lon")
            batch.drop_column("lat")
            batch.drop_column("taken_at")
