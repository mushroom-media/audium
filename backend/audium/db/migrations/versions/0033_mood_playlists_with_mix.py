"""The mood playlists and their mixes become one playlist

The mix of a curated list ("Party Mix", key listmix:<id>) is merged into the list's playlist
(chart:<id>): its extra tracks go into the playlist, and what users saved or took out under the
mix's key moves to the playlist's key. Nothing is deleted that a user made: subscriptions and
exclusions are moved (a duplicate of an existing one is dropped), the mix's tracks live on in the
playlist. Where the list has no playlist of its own (too few of its tracks in the library), the
mix row becomes that playlist. The next generation completes the rest (name, cover, description).

Revision ID: 0033
Revises: 0032
Create Date: 2026-12-22 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0033"
down_revision: str | None = "0032"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MIX = "listmix:"
LIST = "chart:"


def upgrade() -> None:
    conn = op.get_bind()
    mixes = conn.execute(sa.text("SELECT id, key FROM auto_playlists WHERE key LIKE 'listmix:%'")).all()
    for mix_id, key in mixes:
        new_key = LIST + key[len(MIX) :]
        target = conn.execute(sa.text("SELECT id FROM auto_playlists WHERE key = :k"), {"k": new_key}).scalar()
        if target is None:
            # No playlist of its own: the mix becomes it (its items stay where they are).
            conn.execute(
                sa.text("UPDATE auto_playlists SET key = :k, generator = 'chart' WHERE id = :id"),
                {"k": new_key, "id": mix_id},
            )
        else:
            _move_items(conn, mix_id, target)
            for table in ("auto_playlist_items", "auto_playlist_missing", "auto_playlist_access"):
                conn.execute(sa.text(f"DELETE FROM {table} WHERE auto_playlist_id = :id"), {"id": mix_id})
            conn.execute(sa.text("DELETE FROM auto_playlists WHERE id = :id"), {"id": mix_id})
        for table in ("auto_playlist_subscriptions", "auto_playlist_exclusions"):
            # A duplicate (the user saved the playlist too) keeps the existing row.
            conn.execute(sa.text(f"UPDATE OR IGNORE {table} SET key = :n WHERE key = :o"), {"n": new_key, "o": key})
            conn.execute(sa.text(f"DELETE FROM {table} WHERE key = :o"), {"o": key})
        conn.execute(sa.text("DELETE FROM auto_playlist_covers WHERE key LIKE :o"), {"o": key + "%"})


def _move_items(conn, mix_id: int, target: int) -> None:
    """The mix's tracks that the playlist does not hold, at its end."""
    have = set(
        conn.execute(
            sa.text("SELECT track_id FROM auto_playlist_items WHERE auto_playlist_id = :t"), {"t": target}
        ).scalars()
    )
    rank = conn.execute(
        sa.text("SELECT COALESCE(MAX(rank), -1) FROM auto_playlist_items WHERE auto_playlist_id = :t"), {"t": target}
    ).scalar()
    rows = conn.execute(
        sa.text("SELECT track_id, reason FROM auto_playlist_items WHERE auto_playlist_id = :m ORDER BY rank"),
        {"m": mix_id},
    ).all()
    for track_id, reason in rows:
        if track_id in have:
            continue
        rank += 1
        conn.execute(
            sa.text(
                "INSERT INTO auto_playlist_items (auto_playlist_id, rank, track_id, reason) VALUES (:t, :r, :tr, :re)"
            ),
            {"t": target, "r": rank, "tr": track_id, "re": reason},
        )
    conn.execute(
        sa.text(
            "UPDATE auto_playlists SET track_count = (SELECT COUNT(*) FROM auto_playlist_items WHERE auto_playlist_id = :t), "
            "duration_ms = (SELECT COALESCE(SUM(tracks.duration_ms), 0) FROM auto_playlist_items "
            "JOIN tracks ON tracks.id = auto_playlist_items.track_id WHERE auto_playlist_id = :t) WHERE id = :t"
        ),
        {"t": target},
    )


def downgrade() -> None:
    # The merged playlist cannot be split again; the next generation of an older version makes the mixes anew.
    pass
