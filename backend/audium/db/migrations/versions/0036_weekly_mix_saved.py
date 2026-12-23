"""weekly_mix_saved: the Mix der Woche shows in the playlist list only when hearted

Revision ID: 0036
Revises: 0035
Create Date: 2026-12-23 10:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0036"
down_revision: str | None = "0035"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Existing playlists keep their list place: only a Mix der Woche starts unsaved (it is on
    # Entdecken, and one heart puts it in the list). The mix is named "Mix der Woche" without a
    # style from now on; the current ones are renamed the next time they are made.
    with op.batch_alter_table("playlists") as batch:
        batch.add_column(sa.Column("saved", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.execute(
        "UPDATE playlists SET name = 'Mix der Woche', description = 'Jede Woche ein neuer Mix nach deinem Geschmack.' "
        "WHERE kind = 'weekly_mix' AND name LIKE 'Mix der Woche: %'"
    )
    op.execute(
        "UPDATE playlists SET name = 'Mix of the week', description = 'A new mix every week, based on your taste.' "
        "WHERE kind = 'weekly_mix' AND name LIKE 'Mix of the week: %'"
    )


def downgrade() -> None:
    with op.batch_alter_table("playlists") as batch:
        batch.drop_column("saved")
