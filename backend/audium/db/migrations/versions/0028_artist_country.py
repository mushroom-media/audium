"""artists.country, artists.country_source: where an artist comes from

Revision ID: 0028
Revises: 0027
Create Date: 2026-12-17 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0028"
down_revision: str | None = "0027"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Both empty for every artist so far; the MusicBrainz job fills them (the answers of version 1
    # are asked again, services/artist_musicbrainz.py FIELDS_VERSION 2).
    op.add_column("artists", sa.Column("country", sa.Text(), nullable=True))
    op.add_column("artists", sa.Column("country_source", sa.Text(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("artists", schema=None) as batch_op:
        batch_op.drop_column("country_source")
        batch_op.drop_column("country")
