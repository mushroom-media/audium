"""auto_playlist_custom_covers: a cover the admin set for a generated playlist (auto-playlists, charts,
not mixes), for every user of the server (services/auto.py). By playlist key, not id:
it stays when the playlist is generated anew or comes back later.

Revision ID: 0026
Revises: 0025
Create Date: 2026-12-10 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0026"
down_revision: str | None = "0025"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "auto_playlist_custom_covers",
        sa.Column("key", sa.Text(), nullable=False),
        sa.Column("cover_id", sa.Integer(), sa.ForeignKey("covers.id", ondelete="CASCADE"), nullable=False),
        # The built-in design the image was drawn from (1-25), null for an image of the admin's own.
        sa.Column("preset", sa.Integer(), nullable=True),
        sa.Column("updated_at", sa.BigInteger(), nullable=False),
        sa.PrimaryKeyConstraint("key"),
    )


def downgrade() -> None:
    op.drop_table("auto_playlist_custom_covers")
