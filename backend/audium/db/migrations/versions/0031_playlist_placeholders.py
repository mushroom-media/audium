"""playlist_items.local_ref: placeholders for tracks that only lie on one device of the user

A placeholder has no track (track_id is null) and no metadata, only its place in the playlist and
an opaque reference that the device which has the track can resolve.

Revision ID: 0031
Revises: 0030
Create Date: 2026-12-20 18:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0031"
down_revision: str | None = "0030"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("playlist_items") as batch:
        batch.add_column(sa.Column("local_ref", sa.Text(), nullable=True))
        batch.alter_column("track_id", existing_type=sa.Integer(), nullable=True)
        batch.create_check_constraint("ck_playlist_items_track_or_ref", "(track_id IS NULL) <> (local_ref IS NULL)")


def downgrade() -> None:
    # Placeholders cannot exist without the column: they go.
    op.execute("DELETE FROM playlist_items WHERE track_id IS NULL")
    with op.batch_alter_table("playlist_items") as batch:
        batch.drop_constraint("ck_playlist_items_track_or_ref", type_="check")
        batch.alter_column("track_id", existing_type=sa.Integer(), nullable=False)
        batch.drop_column("local_ref")
