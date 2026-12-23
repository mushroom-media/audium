"""Audiobooks stay out of the music features: statistics, rewind, taste, mixes, radio, charts,
auto-playlists and the audio analysis (db/schema.py `not_audiobook`)."""

import pytest
from sqlalchemy import select

from audium.analysis import charts, similarity, taste
from audium.analysis import tasks as analysis_tasks
from audium.analysis.autoplaylists import _present
from audium.db.schema import albums, favorites, play_history, track_features, tracks
from audium.services import discover, never_heard, personal, radio_suggestions, rewind
from audium.services import users as user_service
from audium.services.catalog import album_list
from audium.util import now_ms
from tests.conftest import USER_PW, create_user, tags

DAY = 86_400_000


@pytest.fixture
def world(library, db):
    """One music album and one audiobook (genre), 3 tracks each, all played by alice and favorited."""
    for i in range(3):
        library.add(f"M/{i}.mp3", tags(f"Song {i}", artist="Band", album="Songs", track=i + 1, genre="Rock"))
        library.add(f"B/{i}.mp3", tags(f"Part {i}", artist="Author", album="Book", track=i + 1, genre="Audiobook"))
    library.scan()
    alice = create_user(db, "alice", USER_PW, "user")
    with db.write() as conn:
        rows = conn.execute(select(tracks.c.id, tracks.c.title)).all()
        music = [r.id for r in rows if r.title.startswith("Song")]
        books = [r.id for r in rows if r.title.startswith("Part")]
        now = now_ms()
        conn.execute(
            play_history.insert(),
            [
                {"user_id": alice.id, "track_id": t, "played_at": now - DAY - n, "played_ms": 0, "listened_ms": 1000}
                for t in music + books
                for n in range(2)
            ],
        )
        conn.execute(
            favorites.insert(),
            [{"user_id": alice.id, "item_type": "track", "item_id": t, "created_at": now} for t in music + books],
        )
        conn.execute(tracks.update().values(duration_ms=1000))
    return {"alice": alice, "music": music, "books": books}


def _user(db, world):
    with db.read() as conn:
        return user_service.get_user(conn, world["alice"].id)


def test_statistics_count_only_music(db, world):
    with db.read() as conn:
        stats = personal.listening_stats(conn, world["alice"].id, None, 10)
        assert stats["plays"] == 6
        assert {t["track"]["id"] for t in stats["tracks"]} == set(world["music"])
        assert [a["album"]["title"] for a in stats["albums"]] == ["Songs"]
        assert [a["artist"]["name"] for a in stats["artists"]] == ["Band"]
        for kind in ("recent", "frequent"):
            ids = album_list(conn, world["alice"].id, kind, 10, 0)
            assert ids == [conn.execute(select(albums.c.id).where(albums.c.title == "Songs")).scalar_one()]
        assert [a["title"] for a in personal.recent_albums(conn, world["alice"].id, 10)] == ["Songs"]


def test_rewind_takes_no_audiobook_tracks(db, world):
    year = 2026
    start = rewind.year_start_ms(year)
    with db.write() as conn:
        conn.execute(play_history.update().values(played_at=start + DAY))
        assert set(rewind.top_tracks(conn, world["alice"].id, year)) == set(world["music"])


def test_an_audiobook_is_never_liked(db, world):
    with db.read() as conn:
        liked = taste.affinity(conn, world["alice"].id, world["music"] + world["books"])
    assert set(liked) == set(world["music"])


def test_audiobook_plays_do_not_shape_the_genre_taste_or_the_never_heard_mixes(db, world):
    user = _user(db, world)
    with db.read() as conn:
        plays = discover.family_plays(conn, user, 0)
        recent, played = never_heard._taste(conn, user, now_ms())
    assert plays["Rock"] == 6 and sum(plays.values()) == 6  # not "Audiobook"-family plays
    assert set(played) == set(recent) == set(world["music"])


def test_radio_suggestions_and_rediscover_ignore_audiobooks(db, world):
    user = _user(db, world)
    with db.read() as conn:
        names = {s["name"] for s in radio_suggestions.suggestions(conn, user)}
        found = discover.rediscover(conn, user, now=now_ms() + 365 * DAY)
    assert "Author" not in names and "Book" not in names
    assert "Author" not in str(found) and "Book" not in str(found)


def test_auto_playlists_charts_and_similarity_see_only_music(db, world):
    with db.read() as conn:
        assert set(conn.execute(select(tracks.c.id).where(_present())).scalars()) == set(world["music"])
        library = charts.Library(conn)
        assert library.find("Author", "Part 0") is None
        assert library.find("Band", "Song 0") is not None


def test_no_audio_analysis_for_audiobooks(db, world):
    with db.write() as conn:
        for t in world["music"] + world["books"]:
            conn.execute(
                track_features.insert().values(
                    track_id=t,
                    analyzer="x",
                    analyzer_version=analysis_tasks.features.ANALYZER_VERSION,
                    status="ok",
                    fingerprint="f",
                    analyzed_at=1,
                    bpm=100.0,
                    mode="major",
                    energy=0.5,
                )  # fmt: skip
            )
        ids, _matrix, _names = similarity.feature_matrix(conn)
        assert set(ids.tolist()) == set(world["music"])
        pending = conn.execute(
            select(tracks.c.id)
            .select_from(analysis_tasks._pending_base())
            .where(analysis_tasks._pending_condition(False))
        )
        assert not set(pending.scalars()) & set(world["books"])
        stats = analysis_tasks.analysis_stats(conn)
        assert stats["tracks"] == 3 and stats["analyzed"] == 3


def test_an_audiobook_waits_for_no_analysis_even_when_never_analysed(db, world):
    with db.read() as conn:
        pending = set(
            conn.execute(
                select(tracks.c.id)
                .select_from(analysis_tasks._pending_base())
                .where(analysis_tasks._pending_condition(False))
            ).scalars()
        )
    assert pending == set(world["music"])
