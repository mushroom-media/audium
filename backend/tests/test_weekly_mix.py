"""Mix der Woche (services/weekly_mix.py): every week 30 tracks to a user's taste, a few known."""

from collections import Counter
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import func, insert, select

from audium.analysis import genres as genre_norm
from audium.db.schema import (
    albums,
    favorites,
    genres,
    play_history,
    playlist_items,
    playlists,
    track_features,
    track_genres,
    tracks,
    users,
)
from audium.db.state import get_state
from audium.devtools.gen_testlib import generate_db
from audium.scanner import tasks as scan_tasks
from audium.services import playlists as playlist_service
from audium.services import users as user_service
from audium.services import weekly_mix
from audium.services.discover import DAY_MS
from audium.services.settings import update_settings
from tests.conftest import USER_PW, create_user, login

CET = timezone(timedelta(hours=1))


def ms(*args) -> int:
    return int(datetime(*args, tzinfo=CET).timestamp() * 1000)


MONDAY = ms(2026, 12, 7, 12, 0)  # the week of 7 December
START = weekly_mix.week_start(MONDAY, CET)


@pytest.fixture
def lib(settings, db):
    generate_db(settings, 900, seed=4)
    return db


def family_tracks(conn) -> tuple[str, list[int]]:
    """The broad genre with the most tracks, and its tracks."""
    rows = conn.execute(
        select(track_genres.c.track_id, genres.c.name).join(genres, genres.c.id == track_genres.c.genre_id)
    ).all()
    by_family: dict[str, set[int]] = {}
    for track_id, name in rows:
        if family := genre_norm.family(name):
            by_family.setdefault(family, set()).add(track_id)
    family = max(by_family, key=lambda f: len(by_family[f]))
    return family, sorted(by_family[family])


def play(conn, user_id, track_ids, at, times=1):
    conn.execute(
        insert(play_history),
        [
            {"user_id": user_id, "track_id": t, "played_at": at + n, "played_ms": 1}
            for t in track_ids
            for n in range(times)
        ],
    )


@pytest.fixture
def fan(lib):
    """A user who plays one broad genre: 20 tracks of it often, 10 once, some twice."""
    user = create_user(lib, "fan", USER_PW)
    with lib.write() as conn:
        family, ids = family_tracks(conn)
        assert len(ids) > 80
        often, once, twice = ids[:20], ids[20:30], ids[30:40]
        play(conn, user.id, often, START - 3 * DAY_MS, times=4)
        play(conn, user.id, once, START - 3 * DAY_MS)
        play(conn, user.id, twice, START - 3 * DAY_MS, times=2)
    return {"user": user, "family": family, "ids": ids, "often": often, "once": once, "twice": twice}


def mix_of(db, user_id, start=START, avoid=None):
    with db.read() as conn:
        return weekly_mix.build(conn, user_id, start, avoid)


def test_thirty_tracks_a_few_known_the_rest_rare(lib, fan):
    mix = mix_of(lib, fan["user"].id)
    assert mix.genre == fan["family"] and mix.tempo is None  # no audio analysis: the genre alone
    ids = mix.track_ids
    assert len(ids) == weekly_mix.SIZE == len(set(ids))
    assert set(ids) <= set(fan["ids"])
    known = [t for t in ids if t in fan["often"]]
    assert len(known) == weekly_mix.KNOWN
    # The rest: never played or once; nothing in between (twice is neither known nor rare).
    assert not set(ids) & set(fan["twice"])
    rest = set(ids) - set(known)
    assert len(rest) == weekly_mix.SIZE - weekly_mix.KNOWN
    assert len(rest & set(fan["once"])) < len(rest) / 2  # never played ones first


def test_favourites_are_known_too(lib):
    user = create_user(lib, "faves", USER_PW)
    with lib.write() as conn:
        _, ids = family_tracks(conn)
        favourites = ids[:10]
        conn.execute(
            insert(favorites),
            [{"user_id": user.id, "item_type": "track", "item_id": t, "created_at": 1} for t in favourites],
        )
    mix = mix_of(lib, user.id)  # no plays at all: the taste is the favourites
    assert len(mix.track_ids) == weekly_mix.SIZE
    assert len(set(mix.track_ids) & set(favourites)) == weekly_mix.KNOWN


def test_the_same_week_gives_the_same_mix_also_while_you_play_it(lib, fan):
    first = mix_of(lib, fan["user"].id)
    with lib.write() as conn:
        play(conn, fan["user"].id, first.track_ids[:10], START + DAY_MS, times=5)
    assert mix_of(lib, fan["user"].id).track_ids == first.track_ids
    assert mix_of(lib, fan["user"].id, START + 7 * DAY_MS).track_ids != first.track_ids


def test_few_tracks_per_artist(lib, fan):
    with lib.read() as conn:
        artist_of = dict(conn.execute(select(tracks.c.id, tracks.c.artist_id)).all())
    ids = mix_of(lib, fan["user"].id).track_ids
    assert max(Counter(artist_of[t] for t in ids).values()) <= weekly_mix.PER_ARTIST + 1


def test_audiobooks_are_not_in_a_mix(lib, fan):
    with lib.write() as conn:
        book_albums = select(tracks.c.album_id).where(tracks.c.id.in_(fan["ids"][60:120])).scalar_subquery()
        conn.execute(albums.update().where(albums.c.id.in_(book_albums)).values(kind="audiobook"))
        hidden = set(conn.execute(select(tracks.c.id).where(tracks.c.album_id.in_(book_albums))).scalars())
    ids = mix_of(lib, fan["user"].id).track_ids
    assert len(ids) == weekly_mix.SIZE and not set(ids) & hidden


def test_no_taste_no_mix(lib):
    user = create_user(lib, "new", USER_PW)
    assert mix_of(lib, user.id) is None


def test_plays_of_the_running_week_do_not_count(lib):
    user = create_user(lib, "late", USER_PW)
    with lib.write() as conn:
        _, ids = family_tracks(conn)
        play(conn, user.id, ids[:20], START + DAY_MS, times=3)
    assert mix_of(lib, user.id) is None


def test_a_library_too_small_for_a_mix_gives_none(lib, fan, monkeypatch):
    monkeypatch.setattr(weekly_mix, "SIZE", 10_000)
    monkeypatch.setattr(weekly_mix, "MIN_TRACKS", 10_000)
    assert mix_of(lib, fan["user"].id) is None


def test_a_genre_with_fewer_tracks_than_a_mix_is_still_one(lib, fan, monkeypatch):
    monkeypatch.setattr(weekly_mix, "SIZE", len(fan["ids"]) + 1)  # no genre has that many
    mix = mix_of(lib, fan["user"].id)
    assert mix is not None and weekly_mix.MIN_TRACKS <= len(mix.track_ids) <= len(fan["ids"])


def test_last_weeks_genre_is_not_again_right_away(lib, fan):
    user = fan["user"]
    with lib.write() as conn:
        # A second genre the user plays, so there is another to take.
        other = next(ids for fam, ids in _families(conn).items() if fam != fan["family"] and len(ids) >= 40)
        play(conn, user.id, other[:20], START - DAY_MS, times=4)
    families = {mix_of(lib, user.id, START + w * 7 * DAY_MS, avoid=None).genre for w in range(10)}
    assert len(families) > 1
    for w in range(10):
        first = mix_of(lib, user.id, START + w * 7 * DAY_MS).genre
        assert mix_of(lib, user.id, START + w * 7 * DAY_MS, avoid=first).genre != first


def _families(conn) -> dict[str, list[int]]:
    out: dict[str, set[int]] = {}
    for track_id, name in conn.execute(
        select(track_genres.c.track_id, genres.c.name).join(genres, genres.c.id == track_genres.c.genre_id)
    ):
        if family := genre_norm.family(name):
            out.setdefault(family, set()).add(track_id)
    return {f: sorted(ids) for f, ids in out.items()}


# --- with audio analysis: one tempo band ------------------------------------------------------


def _features(conn, bpm_of: dict[int, float]):
    conn.execute(
        insert(track_features),
        [
            {
                "track_id": t,
                "analyzer": "test",
                "analyzer_version": 1,
                "status": "ok",
                "fingerprint": "x",
                "bpm": bpm,
                "analyzed_at": 1,
            }
            for t, bpm in bpm_of.items()
        ],
    )


def test_with_analysis_the_mix_keeps_the_tempo_you_hear_most(lib, fan):
    ids = fan["ids"]
    bpm = {t: 70.0 for t in ids[::3]} | {t: 110.0 for t in ids[1::3]} | {t: 150.0 for t in ids[2::3]}
    # What the user plays often is fast.
    bpm |= {t: 150.0 for t in fan["often"]}
    with lib.write() as conn:
        _features(conn, bpm)
    mix = mix_of(lib, fan["user"].id)
    assert mix.tempo == "schnelles Tempo"
    assert all(bpm[t] >= 125 for t in mix.track_ids)
    assert len(mix.track_ids) == weekly_mix.SIZE


def test_a_band_too_small_for_a_mix_is_left_out(lib, fan):
    # Only the 20 often played tracks are measured fast (the other played ones are not), the rest slow.
    bpm = {t: 150.0 for t in fan["often"]} | {t: 70.0 for t in fan["ids"][40:]}
    with lib.write() as conn:
        _features(conn, bpm)
    assert mix_of(lib, fan["user"].id).tempo is None  # 20 fast tracks are not enough: the genre alone


def test_a_failed_analysis_does_not_count(lib, fan):
    with lib.write() as conn:
        _features(conn, dict.fromkeys(fan["ids"], 150.0))
        conn.execute(track_features.update().values(status="failed"))
    assert mix_of(lib, fan["user"].id).tempo is None


# --- the playlist ------------------------------------------------------------------------------


def weekly_playlists(db, user_id):
    with db.read() as conn:
        rows = conn.execute(
            select(playlists).where(playlists.c.owner_id == user_id, playlists.c.kind == "weekly_mix")
        ).all()
        return [
            (
                r,
                list(
                    conn.execute(
                        select(playlist_items.c.track_id)
                        .where(playlist_items.c.playlist_id == r.id)
                        .order_by(playlist_items.c.position)
                    ).scalars()
                ),
            )
            for r in rows
        ]


def test_one_playlist_a_user_replaced_every_week(lib, fan):
    user_id = fan["user"].id
    assert weekly_mix.update(lib, MONDAY, CET) == {"made": 1, "failed": 0}
    ((row, first),) = weekly_playlists(lib, user_id)
    assert row.name == f"Mix der Woche: {fan['family']}" and row.visibility == "private"
    assert fan["family"] in row.description and "selten oder nie" in row.description
    assert row.item_count == len(first) == weekly_mix.SIZE

    assert weekly_mix.update(lib, MONDAY + DAY_MS, CET) == {"made": 0, "failed": 0}  # the same week: nothing changes
    assert weekly_playlists(lib, user_id)[0][1] == first

    assert weekly_mix.update(lib, MONDAY + 7 * DAY_MS, CET) == {"made": 1, "failed": 0}
    ((again, second),) = weekly_playlists(lib, user_id)  # replaced, not a second one
    assert again.id == row.id and second != first and again.version > row.version


def test_users_without_taste_get_none_and_disabled_ones_neither(lib, fan):
    create_user(lib, "idle", USER_PW)
    gone = create_user(lib, "gone", USER_PW)
    with lib.write() as conn:
        _, ids = family_tracks(conn)
        play(conn, gone.id, ids[:20], START - DAY_MS, times=4)
        conn.execute(users.update().where(users.c.id == gone.id).values(status="disabled"))
    assert weekly_mix.update(lib, MONDAY, CET) == {"made": 1, "failed": 0}
    with lib.read() as conn:
        assert conn.execute(select(func.count()).where(playlists.c.kind == "weekly_mix")).scalar_one() == 1


def test_a_deleted_mix_stays_away_until_next_week(lib, fan):
    user_id = fan["user"].id
    weekly_mix.update(lib, MONDAY, CET)
    with lib.write() as conn:
        user = user_service.get_user(conn, user_id)
        playlist_service.delete_playlist(conn, user, weekly_playlists(lib, user_id)[0][0].id)
    weekly_mix.update(lib, MONDAY + DAY_MS, CET)
    assert weekly_playlists(lib, user_id) == []
    weekly_mix.update(lib, MONDAY + 7 * DAY_MS, CET)
    assert len(weekly_playlists(lib, user_id)) == 1


def test_a_failing_user_does_not_stop_the_others(lib, fan, monkeypatch):
    other = create_user(lib, "other", USER_PW)
    with lib.write() as conn:
        play(conn, other.id, fan["ids"][:20], START - DAY_MS, times=4)
    real = weekly_mix.build

    def build(conn, user_id, *args):
        if user_id == fan["user"].id:
            raise RuntimeError("broken")
        return real(conn, user_id, *args)

    monkeypatch.setattr(weekly_mix, "build", build)
    assert weekly_mix.update(lib, MONDAY, CET) == {"made": 1, "failed": 1}
    assert [len(weekly_playlists(lib, u)) for u in (fan["user"].id, other.id)] == [0, 1]


def test_the_language_of_the_user_decides_the_name(lib, fan):
    with lib.write() as conn:
        update_settings(conn, fan["user"].id, {"language": "en"})
    weekly_mix.update(lib, MONDAY, CET)
    ((row, _),) = weekly_playlists(lib, fan["user"].id)
    assert row.name == f"Mix of the week: {fan['family']}"
    assert "New every week" in row.description


def test_with_tempo_the_name_says_it(lib, fan):
    with lib.write() as conn:
        _features(conn, dict.fromkeys(fan["ids"], 150.0))
        update_settings(conn, fan["user"].id, {"language": "en"})
    weekly_mix.update(lib, MONDAY, CET)
    ((row, _),) = weekly_playlists(lib, fan["user"].id)
    assert row.name == f"Mix of the week: {fan['family']}, fast tempo"


def test_the_tracks_cannot_be_changed_by_hand(lib, fan, make_client):
    weekly_mix.update(lib, MONDAY, CET)
    ((row, ids),) = weekly_playlists(lib, fan["user"].id)
    client = make_client()
    login(client, "fan", USER_PW)
    listed = [p for p in client.get("/api/v1/playlists").json() if p["kind"] == "weekly_mix"]
    assert [p["id"] for p in listed] == [row.id]
    r = client.post(f"/api/v1/playlists/{row.id}/items", json={"track_ids": [ids[0]]})
    assert r.status_code == 400 and "Mix der Woche" in r.text
    assert client.get(f"/api/v1/playlists/{row.id}/items").json()["items"]


def test_the_scan_worker_makes_them_once_a_week(lib, fan, settings, monkeypatch):
    clock = {"now": MONDAY}
    monkeypatch.setattr(scan_tasks, "now_ms", lambda: clock["now"])
    monkeypatch.setattr(weekly_mix, "now_ms", lambda: clock["now"])
    scheduler = scan_tasks.ScanScheduler(lib, settings)
    scheduler._weekly_mixes()
    ((row, first),) = weekly_playlists(lib, fan["user"].id)
    with lib.read() as conn:
        assert get_state(conn, "weekly_mix.last_week") == str(scan_tasks.week_start(MONDAY))
    version = row.version

    clock["now"] += 2 * DAY_MS
    scheduler._weekly_mixes()  # the same week: not again
    assert weekly_playlists(lib, fan["user"].id)[0][0].version == version

    clock["now"] += 7 * DAY_MS
    scheduler._weekly_mixes()
    assert weekly_playlists(lib, fan["user"].id)[0][1] != first


def test_a_week_with_a_failed_user_is_looked_at_again(lib, fan, settings, monkeypatch):
    other = create_user(lib, "other", USER_PW)
    with lib.write() as conn:
        play(conn, other.id, fan["ids"][:20], START - DAY_MS, times=4)
    monkeypatch.setattr(scan_tasks, "now_ms", lambda: MONDAY)
    monkeypatch.setattr(weekly_mix, "now_ms", lambda: MONDAY)
    real, built = weekly_mix.build, []

    def build(conn, user_id, *args):
        built.append(user_id)
        if user_id == fan["user"].id and len(built) < 3:
            raise RuntimeError("busy")
        return real(conn, user_id, *args)

    monkeypatch.setattr(weekly_mix, "build", build)
    scheduler = scan_tasks.ScanScheduler(lib, settings)
    scheduler._weekly_mixes()
    with lib.read() as conn:
        assert get_state(conn, "weekly_mix.last_week") is None  # not done: one user failed
    assert [len(weekly_playlists(lib, u)) for u in (fan["user"].id, other.id)] == [0, 1]
    scheduler._weekly_mixes()
    with lib.read() as conn:
        assert get_state(conn, "weekly_mix.last_week") == str(scan_tasks.week_start(MONDAY))
    assert [len(weekly_playlists(lib, u)) for u in (fan["user"].id, other.id)] == [1, 1]
    assert built.count(other.id) == 1  # not built twice


def test_audiobooks_do_not_make_the_taste(lib):
    user = create_user(lib, "listener", USER_PW)
    with lib.write() as conn:
        family, ids = family_tracks(conn)
        other = next(f for f, i in _families(conn).items() if f != family and len(i) >= 40)
        other_ids = _families(conn)[other]
        play(conn, user.id, ids[:10], START - DAY_MS, times=2)  # music of one genre
        books = select(tracks.c.album_id).where(tracks.c.id.in_(other_ids)).scalar_subquery()
        conn.execute(albums.update().where(albums.c.id.in_(books)).values(kind="audiobook"))
        play(conn, user.id, other_ids[:30], START - DAY_MS, times=5)  # far more plays, but books
        conn.execute(insert(favorites).values(user_id=user.id, item_type="track", item_id=other_ids[0], created_at=1))
        taste = weekly_mix._genre_taste(conn, user.id, START)
        artists = weekly_mix._artist_taste(conn, user.id, START)
    assert other not in taste and family in taste
    assert len(artists) <= 10
