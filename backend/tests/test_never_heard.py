"""'Noch nie gehört' (services/never_heard.py): a weekly playlist of tracks you never played."""

from collections import Counter
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import func, insert, select

from audium.analysis import autoplaylists, sources
from audium.analysis import genres as genre_norm
from audium.db.schema import (
    artist_similar,
    auto_playlist_items,
    auto_playlists,
    genres,
    play_history,
    track_genres,
    tracks,
)
from audium.devtools.gen_testlib import generate_db
from audium.services import never_heard
from audium.services.discover import DAY_MS, family_lookup
from tests.conftest import USER_PW, create_user, login

CET = timezone(timedelta(hours=1))


def ms(*args) -> int:
    return int(datetime(*args, tzinfo=CET).timestamp() * 1000)


@pytest.mark.parametrize(
    ("now", "start"),
    [
        (ms(2026, 12, 2, 15, 0), ms(2026, 11, 30, 4, 0)),  # Wednesday
        (ms(2026, 11, 30, 4, 0), ms(2026, 11, 30, 4, 0)),  # the very start
        (ms(2026, 11, 30, 3, 59), ms(2026, 11, 23, 4, 0)),  # Monday night still counts to last week
        (ms(2026, 12, 6, 23, 0), ms(2026, 11, 30, 4, 0)),  # Sunday
    ],
)
def test_the_week_starts_monday_early_in_the_morning(now, start):
    assert never_heard.week_start(now, CET) == start


@pytest.mark.parametrize(
    ("now", "start"),
    [
        # Summer time begins Sunday 29 March 2026, ends Sunday 25 October.
        (datetime(2026, 3, 29, 12, 0), datetime(2026, 3, 23, 4, 0)),
        (datetime(2026, 3, 30, 4, 30), datetime(2026, 3, 30, 4, 0)),
        (datetime(2026, 10, 25, 12, 0), datetime(2026, 10, 19, 4, 0)),
        (datetime(2026, 10, 26, 3, 30), datetime(2026, 10, 19, 4, 0)),
    ],
)
def test_the_week_start_over_the_clock_change(now, start):
    berlin = ZoneInfo("Europe/Berlin")
    at = lambda d: int(d.replace(tzinfo=berlin).timestamp() * 1000)  # noqa: E731
    assert never_heard.week_start(at(now), berlin) == at(start)


@pytest.fixture
def lib(settings, db):
    generate_db(settings, 900, seed=4)
    with db.write() as conn:
        autoplaylists.generate(conn)
    return db


@pytest.fixture
def bob(db, make_client):
    user = create_user(db, "bob", USER_PW)
    client = make_client()
    login(client, "bob", USER_PW)
    return user, client


def _play(conn, user, track_ids, at):
    conn.execute(
        insert(play_history), [{"user_id": user.id, "track_id": t, "played_at": at, "played_ms": 1} for t in track_ids]
    )


def test_thirty_tracks_you_never_played_around_one_theme(lib, bob):
    user, client = bob
    now = ms(2026, 12, 2, 12, 0)
    start = never_heard.week_start(now, CET)
    with lib.write() as conn:
        heard = list(conn.execute(select(tracks.c.id).order_by(tracks.c.id).limit(400)).scalars())
        _play(conn, user, heard, start - 3 * DAY_MS)
        got = never_heard.weekly(conn, user, now, CET)
    assert got["theme"] and got["theme"]["kind"] == "genre"
    assert got["name"] == f"Noch nie gehört: {got['theme']['name']}"
    # The theme is in the name only, not again in the description.
    assert got["description"] == "Aus deiner Bibliothek, bisher nie gespielt."
    assert got["week_start"] == start and got["next_at"] == ms(2026, 12, 7, 4, 0)
    ids = [t["id"] for t in got["tracks"]]
    assert len(ids) == never_heard.SIZE == len(set(ids))
    assert not set(ids) & set(heard)
    # All from the theme's playlist.
    with lib.read() as conn:
        auto_id = conn.execute(select(auto_playlists.c.id).where(auto_playlists.c.key == got["theme"]["key"])).scalar()
        members = set(
            conn.execute(
                select(auto_playlist_items.c.track_id).where(auto_playlist_items.c.auto_playlist_id == auto_id)
            ).scalars()
        )
    assert set(ids) <= members
    assert client.get("/api/v1/discover/never-heard").status_code == 200


def test_the_same_all_week_also_while_you_play_it(lib, bob):
    user, _ = bob
    monday, sunday = ms(2026, 11, 30, 5, 0), ms(2026, 12, 6, 22, 0)
    with lib.write() as conn:
        first = never_heard.weekly(conn, user, monday, CET)
        _play(conn, user, [t["id"] for t in first["tracks"][:10]], monday + DAY_MS)
        later = never_heard.weekly(conn, user, sunday, CET)
        next_week = never_heard.weekly(conn, user, ms(2026, 12, 7, 5, 0), CET)
    assert later == first
    # What you played from it is "heard" from the next week on.
    played = {t["id"] for t in first["tracks"][:10]}
    assert not played & {t["id"] for t in next_week["tracks"]}


def test_a_changed_library_changes_little_during_the_week():
    """A scan in the week adds a track to the theme or takes another theme away: the week's
    playlist stays as good as the same (a seeded shuffle of the new pool would be another one)."""
    pool = [(i, i % 40) for i in range(200)]
    before = never_heard._tracks(pool, "week")
    after = never_heard._tracks([*pool, (999, 77)], "week")
    assert len(set(before) - set(after)) <= 1

    themes = [never_heard.Theme(f"genre:{i}", "genre", str(i), None, 1 + i % 3) for i in range(12)]
    picked = never_heard._pick(themes, "week")
    assert never_heard._pick([t for t in themes if t is picked or t.key != themes[3].key], "week") is picked
    assert never_heard._pick(list(reversed(themes)), "week") is picked


def test_another_theme_every_week(lib, bob):
    user, _ = bob
    with lib.read() as conn:
        keys = [
            never_heard.weekly(conn, user, ms(2026, 11, 30, 12, 0) + w * 7 * DAY_MS, CET)["theme"]["key"]
            for w in range(12)
        ]
    assert all(a != b for a, b in zip(keys, keys[1:], strict=False))
    assert len(set(keys)) > 3


def test_themes_near_your_taste_come_more_often(lib, db):
    fan, other = create_user(db, "fan", USER_PW), create_user(db, "other", USER_PW)
    weeks = [ms(2026, 6, 1, 4, 0) + w * 7 * DAY_MS for w in range(40)]
    with lib.write() as conn:
        family_of = family_lookup(conn)
        keys = list(
            conn.execute(
                select(auto_playlists.c.key).where(
                    auto_playlists.c.key.like("family:%") | auto_playlists.c.key.like("genre:%")
                )
            ).scalars()
        )
        fam = Counter(family_of(k) for k in keys).most_common(1)[0][0]
        # A few tracks of that broad genre, played every week: the rest of it is the neighbourhood.
        in_fam = [n for n in conn.execute(select(genres.c.name)).scalars() if genre_norm.family(n) == fam]
        liked = list(
            conn.execute(
                select(track_genres.c.track_id)
                .join(genres, genres.c.id == track_genres.c.genre_id)
                .where(genres.c.name.in_(in_fam))
                .order_by(track_genres.c.track_id)
                .limit(20)
            ).scalars()
        )
        assert liked
        for week in weeks:
            _play(conn, fan, liked, week - DAY_MS)
        share = {}
        for user in (fan, other):
            picks = [never_heard.weekly(conn, user, week + DAY_MS, CET)["theme"]["key"] for week in weeks]
            share[user.username] = sum(family_of(k) == fam for k in picks) / len(picks)
    assert share["fan"] > share["other"] + 0.15, share


def _own_playlist(conn, key, name, generator, track_ids):
    auto_id = conn.execute(
        insert(auto_playlists).values(
            key=key,
            generator=generator,
            name=name,
            name_en=name,
            status="published",
            access="all",
            track_count=len(track_ids),
            created_at=1,
            updated_at=1,
        )
    ).inserted_primary_key[0]
    conn.execute(
        insert(auto_playlist_items),
        [{"auto_playlist_id": auto_id, "rank": i, "track_id": t} for i, t in enumerate(track_ids)],
    )


def test_sound_mixes_and_similar_artists_are_themes_too(lib, bob):
    user, _ = bob
    now = ms(2026, 12, 2, 12, 0)
    start = never_heard.week_start(now, CET)
    with lib.write() as conn:
        ids = list(conn.execute(select(tracks.c.id).order_by(tracks.c.id).limit(60)).scalars())
        _own_playlist(conn, "sound:ambient", "Mix: Ambient", "sound", ids)
        recent, played = never_heard._taste(conn, user, start)
        sound = [t for t in never_heard._playlist_themes(conn, user, start, recent, played) if t.kind == "sound"]
        assert [(t.key, t.name) for t in sound] == [("sound:ambient", "Ambient")]

        # Similar artists only while they come from ListenBrainz, for the artists you play.
        by_artist = dict(
            conn.execute(select(tracks.c.artist_id, func.min(tracks.c.id)).group_by(tracks.c.artist_id)).all()
        )
        fav, *others = list(by_artist)[:6]
        conn.execute(insert(artist_similar), [{"artist_id": fav, "similar_id": o, "score": 1.0} for o in others])
        _play(conn, user, [by_artist[fav]] * 5, start - DAY_MS)
        recent, played = never_heard._taste(conn, user, start)
        assert never_heard._similar_themes(conn, user, recent, played) == []
        sources.save(conn, {"artists": {"on": True}})
        (theme,) = never_heard._similar_themes(conn, user, recent, played)
        artist_of = dict(conn.execute(select(tracks.c.id, tracks.c.artist_id)).all())
    assert theme.key == f"like:{fav}" and theme.kind == "similar" and theme.name.startswith("Ähnlich wie ")
    assert theme.pool and {artist_of[t] for t, _ in theme.pool} <= set(others)


def test_no_theme_without_enough_new_tracks(db, bob):
    user, client = bob
    got = client.get("/api/v1/discover/never-heard").json()
    assert got["theme"] is None and got["tracks"] == [] and got["name"] == "Noch nie gehört"


def test_few_tracks_per_artist_while_others_are_there():
    pool = [(i, 1) for i in range(40)] + [(100 + i, 2 + i) for i in range(20)]
    picked = never_heard._tracks(pool, "seed")
    by_artist = Counter(a for t, a in pool if t in picked)
    assert len(picked) == never_heard.SIZE and by_artist[1] == 10  # 20 others + filled up with artist 1
    assert never_heard._tracks(pool, "seed") == picked
    assert len(never_heard._tracks([(i, 1) for i in range(5)], "x")) == 5
