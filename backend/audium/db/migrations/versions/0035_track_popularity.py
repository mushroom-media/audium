"""track_popularity: plays and listeners of a track at ListenBrainz

Revision ID: 0035
Revises: 0034
Create Date: 2026-12-22 18:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0035"
down_revision: str | None = "0034"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # A new table, empty: no track was asked so far, no existing data changes.
    op.create_table(
        "track_popularity",
        sa.Column("track_id", sa.Integer(), nullable=False),
        sa.Column("listen_count", sa.BigInteger(), nullable=True),
        sa.Column("user_count", sa.BigInteger(), nullable=True),
        sa.Column("source", sa.Text(), nullable=True),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("fetched_at", sa.BigInteger(), nullable=False),
        sa.ForeignKeyConstraint(["track_id"], ["tracks.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("track_id"),
    )


def downgrade() -> None:
    op.drop_table("track_popularity")
