"""artist_images, artists.own_cover_id, artist_musicbrainz.wikidata_id: pictures of artists from Wikimedia Commons

Revision ID: 0030
Revises: 0029
Create Date: 2026-12-20 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0030"
down_revision: str | None = "0029"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "artist_images",
        sa.Column("artist_id", sa.Integer(), nullable=False),
        sa.Column("status", sa.Text(), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("tag_id", sa.Text(), nullable=True),
        sa.Column("mbid", sa.Text(), nullable=True),
        sa.Column("fetched_at", sa.BigInteger(), server_default="0", nullable=False),
        sa.Column("web_cover_id", sa.Integer(), nullable=True),
        sa.Column("credit_author", sa.Text(), nullable=True),
        sa.Column("credit_license", sa.Text(), nullable=True),
        sa.Column("credit_license_url", sa.Text(), nullable=True),
        sa.Column("credit_url", sa.Text(), nullable=True),
        sa.Column("upload_cover_id", sa.Integer(), nullable=True),
        sa.Column("locked", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.ForeignKeyConstraint(
            ["artist_id"], ["artists.id"], name=op.f("fk_artist_images_artist_id_artists"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["web_cover_id"], ["covers.id"], name=op.f("fk_artist_images_web_cover_id_covers"), ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["upload_cover_id"],
            ["covers.id"],
            name=op.f("fk_artist_images_upload_cover_id_covers"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("artist_id", name=op.f("pk_artist_images")),
    )
    # The Wikidata item of an artist, from the answer that also holds genres and country: the
    # artists asked before are asked again (services/artist_musicbrainz.py FIELDS_VERSION 3).
    with op.batch_alter_table("artist_musicbrainz", schema=None) as batch_op:
        batch_op.add_column(sa.Column("wikidata_id", sa.Text(), nullable=True))
    # The artist's own picture (uploaded, artist.jpg or from Wikimedia), without the album cover
    # that `cover_id` falls back to. Until the next refresh it is what `image_id` is.
    with op.batch_alter_table("artists", schema=None) as batch_op:
        batch_op.add_column(sa.Column("own_cover_id", sa.Integer(), nullable=True))
        batch_op.create_foreign_key(
            batch_op.f("fk_artists_own_cover_id_covers"), "covers", ["own_cover_id"], ["id"], ondelete="SET NULL"
        )
    op.execute("UPDATE artists SET own_cover_id = image_id")


def downgrade() -> None:
    with op.batch_alter_table("artists", schema=None) as batch_op:
        batch_op.drop_constraint(batch_op.f("fk_artists_own_cover_id_covers"), type_="foreignkey")
        batch_op.drop_column("own_cover_id")
    with op.batch_alter_table("artist_musicbrainz", schema=None) as batch_op:
        batch_op.drop_column("wikidata_id")
    op.drop_table("artist_images")
