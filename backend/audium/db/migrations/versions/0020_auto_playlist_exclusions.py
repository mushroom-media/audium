"""auto_playlist_exclusions: tracks the admin took out of a generated playlist;
auto_playlist_missing and auto_playlists.list_size: playlists from a list (charts, awards)

Revision ID: 0020
Revises: 0019
Create Date: 2026-11-27 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0020"
down_revision: str | None = "0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "auto_playlist_exclusions",
        sa.Column("key", sa.Text(), nullable=False),
        sa.Column("track_id", sa.Integer(), sa.ForeignKey("tracks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_at", sa.BigInteger(), nullable=False),
        sa.PrimaryKeyConstraint("key", "track_id"),
    )
    op.create_table(
        "auto_playlist_missing",
        sa.Column(
            "auto_playlist_id", sa.Integer(), sa.ForeignKey("auto_playlists.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("rank", sa.Integer(), nullable=False),
        sa.Column("artist", sa.Text(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("note", sa.Text()),
        sa.PrimaryKeyConstraint("auto_playlist_id", "rank"),
    )
    with op.batch_alter_table("auto_playlists") as batch:
        batch.add_column(sa.Column("list_size", sa.Integer()))


def downgrade() -> None:
    with op.batch_alter_table("auto_playlists") as batch:
        batch.drop_column("list_size")
    op.drop_table("auto_playlist_missing")
    op.drop_table("auto_playlist_exclusions")
