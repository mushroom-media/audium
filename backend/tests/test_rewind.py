"""Rewind playlists (services/rewind.py), always with a fixed day."""

import io
from datetime import date, datetime

import pytest
from PIL import Image
from sqlalchemy import delete, func, select

from audium.analysis import charts
from audium.db.schema import play_history, playlists, tracks, users
from audium.db.state import get_state
from audium.scanner import tasks as scan_tasks
from audium.scanner.covers import CoverStore
from audium.services import personal, rewind
from audium.services import playlists as playlist_service
from audium.services import users as user_service
from tests.conftest import USER_PW, create_user, login, tags

DURATION = 200_000  # set for every track, so that "half" is exact
HALF = DURATION // 2


def at(year, month, day, hour=12) -> int:
    return int(datetime(year, month, day, hour).timestamp() * 1000)


@pytest.fixture
def today(monkeypatch):
    """The server's day; `today.set(...)` moves it. The server's time is far later, so that no play
    of a test counts as one from the future."""

    class Today:
        value = date(2026, 12, 6)

        def set(self, year, month, day):
            self.value = date(year, month, day)

    clock = Today()
    monkeypatch.setattr(charts, "today", lambda: clock.value)
    monkeypatch.setattr(personal, "now_ms", lambda: at(2030, 1, 1))
    return clock


@pytest.fixture
def world(library, db, settings, make_client, today):
    for i in range(1, 61):
        library.add(f"A/{i:02d}.mp3", tags(f"Song {i:02d}", track=i))
    library.scan()
    with db.write() as conn:
        conn.execute(tracks.update().values(duration_ms=DURATION))
        ids = [r.id for r in conn.execute(select(tracks.c.id).order_by(tracks.c.track_no))]
    alice = create_user(db, "alice", USER_PW, "user")
    client = make_client()
    login(client, "alice", USER_PW)
    return {"tracks": ids, "alice": alice, "client": client, "store": CoverStore(settings.covers_dir)}


def play(db, user_id, track_ids, when=None, *, listened=DURATION, times=1):
    when = when or at(2026, 5, 1)
    with db.write() as conn:
        conn.execute(
            play_history.insert(),
            [
                {"user_id": user_id, "track_id": t, "played_at": when + n, "played_ms": 0, "listened_ms": listened}
                for t in track_ids
                for n in range(times)
            ],
        )


def rewinds(db, user_id) -> dict[str, list[int]]:
    """Name -> track ids, of the user's Rewind playlists."""
    with db.read() as conn:
        rows = conn.execute(
            select(playlists).where(playlists.c.owner_id == user_id, playlists.c.kind == "rewind")
        ).all()
        user = user_service.get_user(conn, user_id)
        return {
            r.name: [i["track"]["id"] for i in playlist_service.list_items(conn, user, r.id, 100, 0)[0]] for r in rows
        }


def run(db, world):
    return rewind.update(db, world["store"])


def the_rewind(world) -> dict:
    (pl,) = [p for p in world["client"].get("/api/v1/playlists").json() if p["kind"] == "rewind"]
    return pl


# --- what counts -----------------------------------------------------------------------------


def test_a_play_counts_from_half_of_the_track(db, world):
    alice, ids = world["alice"].id, world["tracks"]
    play(db, alice, ids[:19])
    play(db, alice, ids[19:20], listened=HALF)  # exactly half: counts
    play(db, alice, ids[20:21], listened=HALF - 1, times=5)  # less: does not, however often
    play(db, alice, ids[21:22], listened=None)  # not measured (Subsonic app): counts
    run(db, world)
    got = rewinds(db, alice)["Rewind 2026"]
    assert set(got) == set(ids[:20]) | {ids[21]}


def test_fewer_than_20_tracks_make_no_rewind(db, world):
    alice, ids = world["alice"].id, world["tracks"]
    play(db, alice, ids[:19], times=10)
    assert run(db, world) == {"created": 0, "updated": 0}
    assert rewinds(db, alice) == {}
    play(db, alice, ids[19:20])  # the twentieth, later in December
    assert run(db, world) == {"created": 1, "updated": 0}
    assert len(rewinds(db, alice)["Rewind 2026"]) == 20


def test_the_50_most_played_of_the_year_first_the_most_played(db, world):
    alice, ids = world["alice"].id, world["tracks"]
    play(db, alice, ids)
    play(db, alice, ids[55:56], times=3)
    play(db, alice, ids[40:41], times=2)
    play(db, alice, ids[59:60], at(2025, 12, 31, 23), times=50)  # another year
    run(db, world)
    got = rewinds(db, alice)["Rewind 2026"]
    assert len(got) == 50
    assert got[:2] == [ids[55], ids[40]]


def test_each_user_gets_their_own(db, world):
    alice, ids = world["alice"].id, world["tracks"]
    bob = create_user(db, "bob", USER_PW, "user").id
    gone = create_user(db, "gone", USER_PW, "user").id
    play(db, alice, ids[:20])
    play(db, bob, ids[30:55])
    play(db, gone, ids[:20])
    with db.write() as conn:
        conn.execute(users.update().where(users.c.id == gone).values(status="disabled"))
    run(db, world)
    assert set(rewinds(db, alice)["Rewind 2026"]) == set(ids[:20])
    assert set(rewinds(db, bob)["Rewind 2026"]) == set(ids[30:55])
    assert rewinds(db, gone) == {}


def test_equally_often_played_longer_then_later_comes_first(db, world):
    alice, ids = world["alice"].id, world["tracks"]
    play(db, alice, ids[:20], listened=HALF)
    play(db, alice, ids[20:21])  # listened longer
    play(db, alice, ids[21:22], at(2026, 6, 1), listened=HALF)  # played later
    run(db, world)
    assert rewinds(db, alice)["Rewind 2026"][:2] == [ids[20], ids[21]]


# --- when ------------------------------------------------------------------------------------


def test_from_6_december(db, world, today):
    alice = world["alice"].id
    play(db, alice, world["tracks"][:20])
    today.set(2026, 12, 5)
    run(db, world)
    assert rewinds(db, alice) == {}
    today.set(2026, 12, 6)
    run(db, world)
    assert list(rewinds(db, alice)) == ["Rewind 2026"]


def test_refreshed_until_31_december_then_fixed_and_older_years_stay(db, world, today):
    alice, ids = world["alice"].id, world["tracks"]
    play(db, alice, ids[:20])
    run(db, world)
    assert run(db, world) == {"created": 0, "updated": 0}  # nothing new: left alone
    version = the_rewind(world)["version"]

    today.set(2026, 12, 31)
    play(db, alice, ids[20:21], at(2026, 12, 30), times=3)
    assert run(db, world) == {"created": 0, "updated": 1}
    assert rewinds(db, alice)["Rewind 2026"][0] == ids[20]
    assert the_rewind(world)["version"] > version

    # The first run of the new year takes the plays of 31 December in, then it is fixed.
    play(db, alice, ids[21:22], at(2026, 12, 31, 23), times=4)
    today.set(2027, 1, 1)
    assert run(db, world) == {"created": 0, "updated": 1}
    final = rewinds(db, alice)["Rewind 2026"]
    assert final[0] == ids[21]
    play(db, alice, ids[22:23], at(2026, 7, 1), times=9)  # reported late by an app
    today.set(2027, 1, 2)
    assert run(db, world) == {"created": 0, "updated": 0}
    assert rewinds(db, alice)["Rewind 2026"] == final

    play(db, alice, ids[30:50], at(2027, 3, 1))
    today.set(2027, 12, 6)
    run(db, world)
    both = rewinds(db, alice)
    assert both["Rewind 2026"] == final
    assert set(both["Rewind 2027"]) == set(ids[30:50])


def test_last_year_is_made_once_after_a_late_update(db, world, today):
    alice, ids = world["alice"].id, world["tracks"]
    play(db, alice, ids[:25])
    play(db, alice, ids[30:55], at(2027, 2, 1))  # this year: not before December
    today.set(2027, 3, 15)
    assert run(db, world) == {"created": 1, "updated": 0}
    assert set(rewinds(db, alice)["Rewind 2026"]) == set(ids[:25])
    play(db, alice, ids[25:26], at(2026, 8, 1), times=9)
    assert run(db, world) == {"created": 0, "updated": 0}


def test_an_update_in_december_makes_no_rewind_of_the_year_before(db, world):
    alice, ids = world["alice"].id, world["tracks"]
    play(db, alice, ids[:20], at(2025, 5, 1))
    play(db, alice, ids[20:40])
    run(db, world)
    assert list(rewinds(db, alice)) == ["Rewind 2026"]


def test_a_cover_that_cannot_be_stored_is_tried_again(db, world, monkeypatch):
    alice, ids = world["alice"].id, world["tracks"]
    bob = create_user(db, "bob", USER_PW, "user").id
    play(db, alice, ids[:20])
    play(db, bob, ids[:20])
    ingest = world["store"].ingest
    results = iter([None])  # the first user's fails, the second's works
    monkeypatch.setattr(world["store"], "ingest", lambda data: next(results, ingest(data)))
    assert run(db, world) == {"created": 1, "updated": 0}
    assert rewinds(db, alice) == {}
    assert list(rewinds(db, bob)) == ["Rewind 2026"]
    assert run(db, world) == {"created": 1, "updated": 0}
    assert the_rewind(world)["cover"]


def test_a_deleted_rewind_stays_deleted(db, world, today):
    alice, ids = world["alice"].id, world["tracks"]
    play(db, alice, ids[:20])
    run(db, world)
    assert world["client"].delete(f"/api/v1/playlists/{the_rewind(world)['id']}").status_code == 200
    play(db, alice, ids[20:21])
    for day in [(2026, 12, 20), (2027, 1, 1), (2027, 1, 2)]:
        today.set(*day)
        assert run(db, world) == {"created": 0, "updated": 0}
    assert rewinds(db, alice) == {}


def test_a_new_account_with_the_id_of_a_deleted_one_starts_over(db, world):
    ids = world["tracks"]
    bob = create_user(db, "bob", USER_PW, "user").id
    play(db, bob, ids[:20])
    run(db, world)
    with db.write() as conn:
        conn.execute(delete(users).where(users.c.id == bob))
    carol = create_user(db, "carol", USER_PW, "user").id
    assert carol == bob
    with db.write() as conn:  # another account: not the same creation time
        conn.execute(users.update().where(users.c.id == carol).values(created_at=users.c.created_at + 1))
    play(db, carol, ids[:20])
    run(db, world)
    assert list(rewinds(db, carol)) == ["Rewind 2026"]


# --- the playlist ----------------------------------------------------------------------------


def test_it_has_its_own_cover(db, world):
    play(db, world["alice"].id, world["tracks"][:20])
    run(db, world)
    pl = the_rewind(world)
    assert pl["name"] == "Rewind 2026"
    assert pl["role"] == "owner"
    assert pl["rule"] is None and pl["fill_rule"] is None
    assert pl["cover_source"] == "upload"
    assert world["store"].exists(pl["cover"])
    with Image.open(io.BytesIO(rewind.render_cover(2027))) as other:
        assert other.size == (600, 600)
    assert rewind.render_cover(2026) != rewind.render_cover(2027)


def test_its_tracks_cannot_be_changed_by_hand(db, world):
    client, ids = world["client"], world["tracks"]
    play(db, world["alice"].id, ids[:20])
    run(db, world)
    pl = the_rewind(world)["id"]
    item = client.get(f"/api/v1/playlists/{pl}/items").json()["items"][0]["item_id"]
    for response in [
        client.post(f"/api/v1/playlists/{pl}/items", json={"track_ids": ids[30:31]}),
        client.post(f"/api/v1/playlists/{pl}/items/remove", json={"item_ids": [item]}),
        client.post(f"/api/v1/playlists/{pl}/items/{item}/move", json={"after_item_id": None}),
        client.patch(f"/api/v1/playlists/{pl}", json={"track_ids": ids[30:31]}),
    ]:
        assert response.status_code == 400, response.text
    assert client.patch(f"/api/v1/playlists/{pl}", json={"name": "Mein Jahr"}).status_code == 200
    run(db, world)  # renamed, it is still this year's Rewind
    assert list(rewinds(db, world["alice"].id)) == ["Mein Jahr"]


def test_subsonic_apps_see_it_read_only(db, world):
    play(db, world["alice"].id, world["tracks"][:20])
    run(db, world)
    secret = world["client"].post("/api/v1/auth/app-passwords", json={"name": "phone"}).json()["password"]
    auth = {"u": "alice", "p": secret, "v": "1.16.1", "c": "test", "f": "json"}

    def rest(method, **params):
        return world["client"].get(f"/rest/{method}", params=auth | params).json()["subsonic-response"]

    (pl,) = rest("getPlaylists")["playlists"]["playlist"]
    assert pl["name"] == "Rewind 2026" and pl["readonly"] is True and pl["coverArt"]
    for method, params in [
        ("updatePlaylist", {"playlistId": pl["id"], "songIndexToRemove": 0}),
        ("createPlaylist", {"playlistId": pl["id"]}),
    ]:
        assert rest(method, **params)["status"] == "failed"
    assert rest("getPlaylist", id=pl["id"])["playlist"]["songCount"] == 20


# --- the history and the worker --------------------------------------------------------------


def test_history_keeps_what_a_rewind_still_counts(db, world, today, monkeypatch):
    monkeypatch.setattr(personal, "HISTORY_RETENTION", 3)
    alice, track = world["alice"].id, world["tracks"][0]

    def record(when):
        with db.write() as conn:
            personal.record_play(conn, alice, track, 0, played_at=when)

    def years():
        with db.read() as conn:
            return [datetime.fromtimestamp(r[0] / 1000).year for r in conn.execute(
                select(play_history.c.played_at).order_by(play_history.c.played_at)
            )]  # fmt: skip

    play(db, alice, [track], at(2025, 6, 1), times=2)
    today.set(2026, 6, 1)
    for i in range(5):
        record(at(2026, 1, 1 + i))
    assert years() == [2026] * 5  # last year's went, this year's all stay
    today.set(2027, 1, 20)
    record(at(2027, 1, 2))
    assert years() == [2026] * 5 + [2027]  # January: last year is still being filled
    today.set(2027, 2, 1)
    record(at(2027, 1, 3))
    assert years() == [2026, 2027, 2027]

    monkeypatch.setattr(personal, "HISTORY_LIMIT", 4)  # however many there are in a year
    for i in range(6):
        record(at(2027, 1, 4 + i))
    assert len(years()) == 4


def test_the_scan_worker_makes_them_once_a_day(db, settings, world, today):
    alice = world["alice"].id
    play(db, alice, world["tracks"][:20])
    scheduler = scan_tasks.ScanScheduler(db, settings)
    scheduler._periodic()
    assert list(rewinds(db, alice)) == ["Rewind 2026"]
    with db.read() as conn:
        assert get_state(conn, "rewind.last_day") == "2026-12-06"

    play(db, alice, world["tracks"][20:21], times=3)
    scheduler._periodic()  # the same day: not again
    assert len(rewinds(db, alice)["Rewind 2026"]) == 20
    today.set(2026, 12, 7)
    scheduler._periodic()
    assert len(rewinds(db, alice)["Rewind 2026"]) == 21
    with db.read() as conn:
        assert conn.execute(select(func.count()).where(playlists.c.kind == "rewind")).scalar_one() == 1
