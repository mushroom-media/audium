"""artists.country_asked_at: when ListenBrainz was last asked for an artist's country

Revision ID: 0032
Revises: 0031
Create Date: 2026-12-21 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0032"
down_revision: str | None = "0031"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Empty for every artist so far: none was asked. The countries that are there stay as they are.
    op.add_column("artists", sa.Column("country_asked_at", sa.BigInteger(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("artists", schema=None) as batch_op:
        batch_op.drop_column("country_asked_at")
