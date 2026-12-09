"""albums.custom_cover_id: a cover an admin set by hand (uploaded or found online). It comes
before what the scanner finds, so a rescan keeps it (services/album_covers.py).

Revision ID: 0025
Revises: 0024
Create Date: 2026-12-08 23:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0025"
down_revision: str | None = "0024"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("albums", schema=None) as batch_op:
        batch_op.add_column(sa.Column("custom_cover_id", sa.Integer(), nullable=True))
        batch_op.create_foreign_key(
            batch_op.f("fk_albums_custom_cover_id_covers"), "covers", ["custom_cover_id"], ["id"], ondelete="SET NULL"
        )


def downgrade() -> None:
    with op.batch_alter_table("albums", schema=None) as batch_op:
        batch_op.drop_constraint(batch_op.f("fk_albums_custom_cover_id_covers"), type_="foreignkey")
        batch_op.drop_column("custom_cover_id")
