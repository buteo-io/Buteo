"""ensure partial unique index ux_trips_one_ongoing_per_device exists

Replaces the raw SQL that init_core_db ran after every SQLite upgrade.
0001 already creates the index, so this only repairs DBs that lack it.

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-20
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_index(
        "ux_trips_one_ongoing_per_device",
        "trips",
        ["device_id"],
        unique=True,
        if_not_exists=True,
        postgresql_where=sa.text("ended_at IS NULL"),
        sqlite_where=sa.text("ended_at IS NULL"),
    )


# The index belongs to 0001; dropping it here would leave a DB at 0003 without it.
def downgrade() -> None:
    pass
