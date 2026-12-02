"""auto_playlists.cover_hash_en: the cover with English text (playlists from a list, see
analysis/chart_covers.py); cover_hash holds the German one. Null for every other playlist.

Revision ID: 0022
Revises: 0021
Create Date: 2026-12-01 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0022"
down_revision: str | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("auto_playlists") as batch:
        batch.add_column(sa.Column("cover_hash_en", sa.Text()))


def downgrade() -> None:
    with op.batch_alter_table("auto_playlists") as batch:
        batch.drop_column("cover_hash_en")
