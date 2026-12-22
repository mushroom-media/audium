"""Audiobooks: kind of library folders and albums, chapters of tracks

Revision ID: 0034
Revises: 0033
Create Date: 2026-12-22 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0034"
down_revision: str | None = "0033"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Everything that exists is music until a scan (or an admin) says otherwise.
    op.add_column("library_roots", sa.Column("kind", sa.Text(), nullable=False, server_default="music"))
    op.add_column("albums", sa.Column("kind", sa.Text(), nullable=False, server_default="music"))
    op.add_column("albums", sa.Column("kind_manual", sa.Boolean(), nullable=False, server_default=sa.false()))
    # NULL = chapters not read yet. Only .m4b files can have chapters worth reading; every other file
    # of an existing library counts as read (none), so the next scan re-reads just the .m4b files.
    op.add_column("tracks", sa.Column("chapter_count", sa.Integer(), nullable=True))
    op.execute("UPDATE tracks SET chapter_count = 0 WHERE lower(rel_path) NOT LIKE '%.m4b'")
    op.create_table(
        "chapters",
        sa.Column("track_id", sa.Integer(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("start_ms", sa.BigInteger(), nullable=False),
        sa.Column("end_ms", sa.BigInteger(), nullable=False),
        sa.ForeignKeyConstraint(["track_id"], ["tracks.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("track_id", "position"),
    )


def downgrade() -> None:
    op.drop_table("chapters")
    with op.batch_alter_table("tracks", schema=None) as batch_op:
        batch_op.drop_column("chapter_count")
    with op.batch_alter_table("albums", schema=None) as batch_op:
        batch_op.drop_column("kind_manual")
        batch_op.drop_column("kind")
    with op.batch_alter_table("library_roots", schema=None) as batch_op:
        batch_op.drop_column("kind")
