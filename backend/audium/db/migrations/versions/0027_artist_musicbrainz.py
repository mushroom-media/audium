"""artist_musicbrainz, artist_genres: what MusicBrainz knows about an artist, starting with its genres

Revision ID: 0027
Revises: 0026
Create Date: 2026-12-17 10:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0027"
down_revision: str | None = "0026"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "artist_musicbrainz",
        sa.Column("artist_id", sa.Integer(), nullable=False),
        sa.Column("mbid", sa.Text(), nullable=True),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("fetched_at", sa.BigInteger(), nullable=False),
        sa.ForeignKeyConstraint(
            ["artist_id"], ["artists.id"], name=op.f("fk_artist_musicbrainz_artist_id_artists"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("artist_id", name=op.f("pk_artist_musicbrainz")),
    )
    op.create_table(
        "artist_genres",
        sa.Column("artist_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("slug", sa.Text(), nullable=False),
        sa.Column("votes", sa.Integer(), nullable=False),
        sa.Column("source", sa.Text(), server_default="musicbrainz", nullable=False),
        sa.ForeignKeyConstraint(
            ["artist_id"], ["artists.id"], name=op.f("fk_artist_genres_artist_id_artists"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("artist_id", "name", name=op.f("pk_artist_genres")),
    )
    with op.batch_alter_table("artist_genres", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_artist_genres_slug"), ["slug"], unique=False)


def downgrade() -> None:
    op.drop_table("artist_genres")
    op.drop_table("artist_musicbrainz")
