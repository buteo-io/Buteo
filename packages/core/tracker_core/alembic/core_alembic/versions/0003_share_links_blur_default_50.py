"""share_links.blur_meters server_default 0 -> 50 (match ORM default)

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-20
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


# Existing rows are left alone: a stored 0 means "blur off" and is valid data.
def upgrade() -> None:
    with op.batch_alter_table("share_links") as batch_op:
        batch_op.alter_column("blur_meters", existing_type=sa.Integer(), existing_nullable=False, server_default="50")


def downgrade() -> None:
    with op.batch_alter_table("share_links") as batch_op:
        batch_op.alter_column("blur_meters", existing_type=sa.Integer(), existing_nullable=False, server_default="0")
