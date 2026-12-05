"""auto_playlist_subscriptions: "save" on an auto-playlist or mix subscribes to it instead of copying
its tracks (services/auto.py). The saved playlist follows the auto-playlist and cannot be edited.

Playlists saved before (kind "frozen_auto", copies) become subscriptions where that is safe: a
private copy whose name and description are those of exactly one auto-playlist its owner can see,
untouched since (still at the version it was saved with: no track added, removed or moved, no
rename; no cover of its own; not shared). Those copies go; every
other one stays an ordinary playlist of its owner. Nothing is lost: a database copy is made before
every migration (db/migrate.py).

Revision ID: 0023
Revises: 0022
Create Date: 2026-12-04 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0023"
down_revision: str | None = "0022"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "auto_playlist_subscriptions",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        # By key, not id: it outlives the playlist going away (it then shows as not available).
        sa.Column("key", sa.Text(), nullable=False),
        # The name it had when saved: shown when it is not available any more.
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("created_at", sa.BigInteger(), nullable=False),
        sa.PrimaryKeyConstraint("user_id", "key"),
    )
    _convert_copies(op.get_bind())


def _convert_copies(conn: sa.Connection) -> None:
    copies = conn.execute(
        sa.text(
            "SELECT p.id, p.owner_id, p.name, p.description, p.created_at, u.role FROM playlists p "
            "JOIN users u ON u.id = p.owner_id "
            "WHERE p.kind = 'frozen_auto' AND p.visibility = 'private' "
            # As saved: a copy is made at version 1 and its tracks raise it once (2). Any change
            # since (a track added, removed or moved, renamed, another description) raised it
            # further (services/playlists.py).
            "AND p.version <= 2 "
            "AND p.cover_id IS NULL AND p.cover_preset IS NULL "
            "AND NOT EXISTS (SELECT 1 FROM playlist_shares s WHERE s.playlist_id = p.id) "
            # A track added by hand (auto = 0, migration 0019) means the copy was changed.
            "AND NOT EXISTS (SELECT 1 FROM playlist_items i WHERE i.playlist_id = p.id AND i.auto = 0)"
        )
    ).all()
    for c in copies:
        matches = conn.execute(
            sa.text(
                "SELECT a.id, a.key, a.status, a.access FROM auto_playlists a "
                "WHERE a.name = :name AND a.description IS :description AND a.status != 'dismissed'"
            ),
            {"name": c.name, "description": c.description},
        ).all()
        if len(matches) != 1:
            continue  # gone, renamed or ambiguous: when in doubt, it stays a playlist
        auto = matches[0]
        if c.role != "admin":
            if auto.status != "published" or auto.access == "admin_only":
                continue
            if (
                auto.access == "restricted"
                and not conn.execute(
                    sa.text("SELECT 1 FROM auto_playlist_access WHERE auto_playlist_id = :a AND user_id = :u"),
                    {"a": auto.id, "u": c.owner_id},
                ).first()
            ):
                continue
        conn.execute(
            sa.text(
                "INSERT OR IGNORE INTO auto_playlist_subscriptions (user_id, key, name, created_at) "
                "VALUES (:u, :k, :n, :t)"
            ),
            {"u": c.owner_id, "k": auto.key, "n": c.name, "t": c.created_at},
        )
        conn.execute(sa.text("DELETE FROM playlist_items WHERE playlist_id = :p"), {"p": c.id})
        conn.execute(sa.text("DELETE FROM playlist_events WHERE playlist_id = :p"), {"p": c.id})
        conn.execute(sa.text("DELETE FROM playlists WHERE id = :p"), {"p": c.id})


def downgrade() -> None:
    op.drop_table("auto_playlist_subscriptions")
