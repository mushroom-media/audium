"""Automatic downloads (services/auto_downloads.py): the list of tracks an app loads by itself."""

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import insert, select

from audium.analysis import autoplaylists
from audium.analysis.similarity import VectorIndex
from audium.db.schema import auto_playlist_items, auto_playlists, play_history, tracks
from audium.devtools.gen_testlib import generate_db
from audium.services import auto_downloads
from audium.services.discover import DAY_MS
from tests.conftest import USER_PW, create_user, login

CET = timezone(timedelta(hours=1))
NOW = int(datetime(2026, 12, 20, 12, 0, tzinfo=CET).timestamp() * 1000)
LIMIT = 300_000_000


@pytest.fixture
def lib(settings, db):
    generate_db(settings, 900, seed=4)
    with db.write() as conn:
        autoplaylists.generate(conn)
        ids = list(conn.execute(select(tracks.c.id).order_by(tracks.c.id)).scalars())
        _playlist(conn, "sound:warm", "Mix: Warm", "sound", ids[100:400])
        _playlist(conn, "chart:top", "Charts", "chart", ids[600:640])
    return db


def _playlist(conn, key, name, generator, track_ids):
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


@pytest.fixture
def fan(db, lib):
    """A user who played a lot (the first tracks of the "Warm" mix and some more)."""
    user = create_user(db, "fan", USER_PW)
    with db.write() as conn:
        heard = list(conn.execute(select(tracks.c.id).order_by(tracks.c.id).limit(400).offset(100)).scalars())
        conn.execute(
            insert(play_history),
            [
                {"user_id": user.id, "track_id": t, "played_at": NOW - 3 * DAY_MS - i, "played_ms": 1}
                for i, t in enumerate(heard[:60] * 2)
            ],
        )
    return user


def _suggest(db, user, limit=LIMIT, exclude=frozenset()):
    with db.read() as conn:
        return auto_downloads.suggest(conn, user, limit, exclude, VectorIndex(), NOW, CET)


def _bytes(got, source):
    return sum(t["size"] for t in got["tracks"] if t["source"] == source)


def test_the_limit_is_kept_and_nearly_used(db, fan):
    got = _suggest(db, fan)
    assert got["limit_bytes"] == LIMIT
    assert got["total_bytes"] == sum(t["size"] for t in got["tracks"]) <= LIMIT
    assert got["total_bytes"] > LIMIT * 0.9  # tracks are 2 to 40 MB: the last gap is small
    assert got["little_taste"] is False


def test_about_seventy_percent_known_and_thirty_discover(db, fan):
    got = _suggest(db, fan)
    known, discover = _bytes(got, "known"), _bytes(got, "discover")
    assert known <= LIMIT * 0.7 and discover <= LIMIT * 0.3
    assert known > LIMIT * 0.6 and discover > LIMIT * 0.2
    assert {t["source"] for t in got["tracks"]} <= set(auto_downloads.SOURCES)


def test_discover_tracks_were_never_played(db, fan):
    with db.read() as conn:
        played = set(conn.execute(select(play_history.c.track_id).where(play_history.c.user_id == fan.id)).scalars())
    got = _suggest(db, fan)
    discover = [t["id"] for t in got["tracks"] if t["source"] == "discover"]
    assert discover and not set(discover) & played


def test_no_track_twice_and_downloaded_ones_are_left_out(db, fan):
    first = _suggest(db, fan)
    ids = [t["id"] for t in first["tracks"]]
    assert len(ids) == len(set(ids))
    downloaded = set(ids[: len(ids) // 2])
    again = _suggest(db, fan, exclude=downloaded)
    again_ids = [t["id"] for t in again["tracks"]]
    assert len(again_ids) == len(set(again_ids))
    assert not downloaded & set(again_ids)
    # The space is filled with other tracks.
    assert again["total_bytes"] > LIMIT * 0.9


def test_the_same_week_gives_the_same_list(db, fan):
    ids = lambda g: [t["id"] for t in g["tracks"]]  # noqa: E731
    assert ids(_suggest(db, fan)) == ids(_suggest(db, fan))


def test_the_mix_of_sources_is_spread_through_the_list(db, fan):
    sources = [t["source"] for t in _suggest(db, fan)["tracks"]]
    first_half = sources[: len(sources) // 2]
    assert {"known", "discover"} <= set(first_half)


def test_little_listening_is_filled_with_charts_new_and_random(db, lib):
    user = create_user(db, "newbie", USER_PW)
    got = _suggest(db, user)
    assert got["little_taste"] is True
    assert not _bytes(got, "known")
    assert _bytes(got, "fallback") > _bytes(got, "discover")
    assert got["total_bytes"] <= LIMIT and got["total_bytes"] > LIMIT * 0.9
    ids = [t["id"] for t in got["tracks"]]
    assert len(ids) == len(set(ids))
    # The chart is part of it.
    with lib.read() as conn:
        chart = set(
            conn.execute(
                select(auto_playlist_items.c.track_id)
                .join(auto_playlists, auto_playlists.c.id == auto_playlist_items.c.auto_playlist_id)
                .where(auto_playlists.c.key == "chart:top")
            ).scalars()
        )
    assert chart & set(ids)


def test_a_limit_below_every_track_gives_an_empty_list(db, fan):
    got = _suggest(db, fan, limit=1_000_000)
    assert got["tracks"] == [] and got["total_bytes"] == 0


def test_a_missing_track_is_never_suggested(db, fan):
    with db.write() as conn:
        gone = list(conn.execute(select(tracks.c.id).order_by(tracks.c.id).limit(300)).scalars())
        conn.execute(tracks.update().where(tracks.c.id.in_(gone)).values(missing_since=1))
    got = _suggest(db, fan)
    assert not set(gone) & {t["id"] for t in got["tracks"]}


def test_the_endpoint_needs_a_login(client):
    assert client.post("/api/v1/discover/auto-downloads", json={"limit_mb": 100}).status_code == 401


def test_the_endpoint_answers_with_sizes_and_sources(lib, make_client):
    create_user(lib, "bob", USER_PW)
    client = make_client()
    login(client, "bob", USER_PW)
    with lib.read() as conn:
        downloaded = list(conn.execute(select(tracks.c.id).order_by(tracks.c.id).limit(50)).scalars())
    res = client.post("/api/v1/discover/auto-downloads", json={"limit_mb": 200, "exclude": downloaded})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["limit_bytes"] == 200_000_000 and body["total_bytes"] <= 200_000_000
    assert body["tracks"] and {"size", "source", "title", "id"} <= set(body["tracks"][0])
    assert not set(downloaded) & {t["id"] for t in body["tracks"]}


@pytest.mark.parametrize("body", [{"limit_mb": 0}, {"limit_mb": -5}, {}, {"limit_mb": 10, "exclude": ["x"]}])
def test_the_endpoint_rejects_a_bad_request(lib, make_client, body):
    create_user(lib, "bob", USER_PW)
    client = make_client()
    login(client, "bob", USER_PW)
    assert client.post("/api/v1/discover/auto-downloads", json=body).status_code == 422
