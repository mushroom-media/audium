"""Placeholders in playlists: a track that lies on one device of the user only (migration 0031).

The server keeps the place and an opaque reference, no metadata. Only the user who put one in
gets it back (and only when the app asks for it); web UI, other users and Subsonic never see it.
"""

import pytest
from sqlalchemy import select, text

from audium.db.schema import playlist_items, tracks
from tests.conftest import USER_PW, create_user, login, tags

ASK = {"placeholders": "true"}
API = "/api/v1/playlists"


@pytest.fixture
def world(library, db, make_client):
    for i in range(1, 5):
        library.add(f"A/{i}.mp3", tags(f"Song {i}", track=i))
    library.scan()
    with db.read() as conn:
        track_ids = [r.id for r in conn.execute(select(tracks.c.id).order_by(tracks.c.track_no))]
    people = {}
    for name in ("alice", "bob", "carol"):
        user = create_user(db, name, USER_PW, "user")
        c = make_client()
        login(c, name, USER_PW)
        people[name] = (user, c)
    alice, bob = people["alice"][1], people["bob"]
    pl = alice.post(API, json={"name": "Mixed", "track_ids": track_ids[:2]}).json()
    alice.put(f"{API}/{pl['id']}/shares/{bob[0].id}", json={"role": "editor"})
    alice.put(f"{API}/{pl['id']}/shares/{people['carol'][0].id}", json={"role": "viewer"})
    return {"pl": pl["id"], "tracks": track_ids, "alice": alice, "bob": bob[1], "carol": people["carol"][1], "db": db}


def items(client, pl, placeholders=False):
    r = client.get(f"{API}/{pl}/items", params={"placeholders": "true"} if placeholders else None)
    assert r.status_code == 200
    return r.json()


def order(client, pl, placeholders=True):
    return [i["local_ref"] or i["track"]["title"] for i in items(client, pl, placeholders)["items"]]


def test_a_placeholder_keeps_its_place_and_only_the_reference(world):
    alice, pl = world["alice"], world["pl"]
    r = alice.post(f"{API}/{pl}/items", json={"local_refs": ["dev1.42"], "position": "start"})
    assert r.status_code == 200 and len(r.json()["item_ids"]) == 1
    assert order(alice, pl) == ["dev1.42", "Song 1", "Song 2"]
    placeholder = items(alice, pl, True)["items"][0]
    assert placeholder["track"] is None and placeholder["available"] is False
    # Nothing else about it is stored: no title, artist, album or file name.
    with world["db"].read() as conn:
        row = conn.execute(select(playlist_items).where(playlist_items.c.id == placeholder["item_id"])).one()
    assert row.track_id is None and row.local_ref == "dev1.42"
    assert set(row._mapping) == {
        "id",
        "playlist_id",
        "track_id",
        "local_ref",
        "position",
        "added_by",
        "added_at",
        "auto",
    }


def test_the_web_ui_and_counts_never_see_placeholders(world):
    alice, pl = world["alice"], world["pl"]
    before = alice.get(f"{API}/{pl}").json()
    alice.post(f"{API}/{pl}/items", json={"local_refs": ["dev1.1", "dev1.2"]})
    plain = items(alice, pl)
    assert [i["track"]["title"] for i in plain["items"]] == ["Song 1", "Song 2"] and plain["total"] == 2
    assert items(alice, pl, True)["total"] == 4
    after = alice.get(f"{API}/{pl}", params=ASK).json()
    # Count and time are what is visible to anybody; the app adds the ones its device knows.
    assert (after["item_count"], after["duration_ms"]) == (before["item_count"], before["duration_ms"])
    assert before["own_placeholders"] == 0 and after["own_placeholders"] == 2
    assert alice.get(API, params=ASK).json()[0]["own_placeholders"] == 2
    # Not asked (web UI): 0 and no extra query.
    assert alice.get(f"{API}/{pl}").json()["own_placeholders"] == 0
    assert alice.get(API).json()[0]["own_placeholders"] == 0


def test_other_users_never_get_a_placeholder_not_even_with_the_flag(world):
    alice, bob, carol, pl = world["alice"], world["bob"], world["carol"], world["pl"]
    alice.post(f"{API}/{pl}/items", json={"local_refs": ["alicedev.7"]})
    for other in (bob, carol):
        assert order(other, pl, placeholders=True) == ["Song 1", "Song 2"]
        assert items(other, pl, True)["total"] == 2
        assert other.get(f"{API}/{pl}", params=ASK).json()["own_placeholders"] == 0
    # An editor's own placeholders are their own: the owner does not get them.
    bob.post(f"{API}/{pl}/items", json={"local_refs": ["bobdev.3"]})
    assert order(bob, pl) == ["Song 1", "Song 2", "bobdev.3"]
    assert order(alice, pl) == ["Song 1", "Song 2", "alicedev.7"]
    assert carol.post(f"{API}/{pl}/items", json={"local_refs": ["x"]}).status_code == 403


def test_other_edits_leave_placeholders_in_place(world):
    alice, bob, pl, t = world["alice"], world["bob"], world["pl"], world["tracks"]
    alice.post(f"{API}/{pl}/items", json={"local_refs": ["d.1"], "position": "start"})
    first, second = [i["item_id"] for i in items(alice, pl)["items"]]
    # Reordering the visible tracks, adding after one, removing one: the placeholder stays.
    bob.post(f"{API}/{pl}/items/{first}/move", json={"after_item_id": second})
    bob.post(f"{API}/{pl}/items", json={"track_ids": [t[2]], "position": "after", "after_item_id": second})
    assert order(alice, pl) == ["d.1", "Song 2", "Song 3", "Song 1"]
    bob.post(f"{API}/{pl}/items/remove", json={"item_ids": [second]})
    assert order(alice, pl) == ["d.1", "Song 3", "Song 1"]
    placeholder = items(alice, pl, True)["items"][0]["item_id"]
    alice.post(f"{API}/{pl}/items/{placeholder}/move", json={"after_item_id": None})
    assert order(alice, pl) == ["d.1", "Song 3", "Song 1"]
    alice.post(f"{API}/{pl}/items/{placeholder}/move", json={"after_item_id": items(alice, pl)["items"][-1]["item_id"]})
    assert order(alice, pl) == ["Song 3", "Song 1", "d.1"]
    assert alice.post(f"{API}/{pl}/items/remove", json={"item_ids": [placeholder]}).status_code == 200
    assert order(alice, pl) == ["Song 3", "Song 1"]


def test_tracks_and_placeholders_in_one_request_and_in_a_new_playlist(world):
    alice, t = world["alice"], world["tracks"]
    made = alice.post(API, json={"name": "New", "track_ids": [t[0]], "local_refs": ["d.9"]})
    assert made.status_code == 201 and made.json()["own_placeholders"] == 1
    pl = made.json()["id"]
    assert order(alice, pl) == ["Song 1", "d.9"]
    only = alice.post(API, json={"name": "Only", "local_refs": ["d.1"]}).json()
    assert order(alice, only["id"]) == ["d.1"]
    both = alice.post(f"{API}/{pl}/items", json={"track_ids": [t[1]], "local_refs": ["d.10"]})
    assert both.status_code == 200 and len(both.json()["item_ids"]) == 2
    assert order(alice, pl) == ["Song 1", "d.9", "Song 2", "d.10"]


@pytest.mark.parametrize("bad", ["", "a b", "a/b", "ä", "x" * 65])
def test_a_reference_must_be_opaque_and_short(world, bad):
    r = world["alice"].post(f"{API}/{world['pl']}/items", json={"local_refs": [bad]})
    assert r.status_code == 400


def test_nothing_to_add_and_smart_playlists(world):
    alice, pl = world["alice"], world["pl"]
    assert alice.post(f"{API}/{pl}/items", json={}).status_code == 400
    rule = {"all": [{"field": "title", "op": "contains", "value": "Song"}]}
    smart = alice.post(API, json={"name": "Smart", "rule": rule, "local_refs": ["d.1"]})
    assert smart.status_code == 400


def test_filling_anew_keeps_the_placeholders(world):
    alice, pl, t = world["alice"], world["pl"], world["tracks"]
    alice.post(f"{API}/{pl}/items", json={"local_refs": ["d.1"]})
    r = alice.patch(f"{API}/{pl}", json={"track_ids": [t[2], t[3]]})
    assert r.status_code == 200 and r.json()["own_placeholders"] == 1
    assert order(alice, pl) == ["d.1", "Song 3", "Song 4"] or order(alice, pl) == ["Song 3", "Song 4", "d.1"]
    assert "d.1" in order(alice, pl)


def test_a_track_leaving_the_library_takes_only_its_own_items(world, db):
    alice, pl, t = world["alice"], world["pl"], world["tracks"]
    alice.post(f"{API}/{pl}/items", json={"local_refs": ["d.1"]})
    with db.write() as conn:
        conn.execute(tracks.delete().where(tracks.c.id == t[0]))
    assert order(alice, pl) == ["Song 2", "d.1"]


def test_a_rescan_does_not_count_placeholders(world, library):
    alice, pl = world["alice"], world["pl"]
    alice.post(f"{API}/{pl}/items", json={"local_refs": ["d.1"]})
    with world["db"].write() as conn:
        from audium.scanner.scan import Scanner

        conn.execute(text(Scanner._PLAYLIST_AGG))
    assert alice.get(f"{API}/{pl}").json()["item_count"] == 2


def test_deleting_the_playlist_deletes_its_placeholders(world, db):
    alice, pl = world["alice"], world["pl"]
    alice.post(f"{API}/{pl}/items", json={"local_refs": ["d.1"]})
    assert alice.delete(f"{API}/{pl}").status_code == 200
    with db.read() as conn:
        assert conn.execute(select(playlist_items).where(playlist_items.c.local_ref.is_not(None))).all() == []
