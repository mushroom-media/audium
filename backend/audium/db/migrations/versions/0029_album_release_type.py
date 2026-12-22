"""albums.release_type: the MusicBrainz release type of an album (album; live, album; compilation, ...)

Revision ID: 0029
Revises: 0028
Create Date: 2026-12-19 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0029"
down_revision: str | None = "0028"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # NULL for every album so far: the next scan reads the tags of such albums once (an album
    # without the tag then gets "" and is not read again for this).
    op.add_column("albums", sa.Column("release_type", sa.Text(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("albums", schema=None) as batch_op:
        batch_op.drop_column("release_type")
