"""Playlists as files: M3U/M3U8, CSV and XSPF in (matched with the library, previewed, then saved),
M3U8 and CSV out."""

import csv
import io

import pytest
from sqlalchemy import select

from audium.db.schema import tracks
from audium.errors import BadRequest
from audium.services import playlist_io as pio
from tests.conftest import USER_PW, create_user, login, tags

API = "/api/v1/playlists"

SONGS = [
    # rel_path, title, artist, album
    ("Beatles/Abbey Road/01 Come Together.mp3", "Come Together", "The Beatles", "Abbey Road"),
    ("Beatles/Abbey Road/02 Something.mp3", "Something", "The Beatles", "Abbey Road"),
    ("Nena/99 Luftballons/01 99 Luftballons.mp3", "99 Luftballons", "Nena", "99 Luftballons"),
    ("Mötley/Dr. Feelgood/01 Kickstart My Heart.mp3", "Kickstart My Heart", "Mötley Crüe", "Dr. Feelgood"),
    ("Björk/Debut/01 Human Behaviour.mp3", "Human Behaviour", "Björk", "Debut"),
    ("Misc/Hits/01.mp3", "Alpha", "Zed", "Hits"),
    ("Misc/Other/01.mp3", "Beta", "Zed", "Other"),
    ("Remaster/Disc/01 Heroes.mp3", "Heroes", "David Bowie", "Heroes"),
]


@pytest.fixture
def world(library, db, make_client):
    for i, (rel, title, artist, album) in enumerate(SONGS, 1):
        library.add(rel, tags(title, artist, album, track=i))
    library.scan()
    with db.read() as conn:
        ids = {r.title: r.id for r in conn.execute(select(tracks.c.id, tracks.c.title))}
    alice = create_user(db, "alice", USER_PW, "user")
    bob = create_user(db, "bob", USER_PW, "user")
    a, b = make_client(), make_client()
    login(a, "alice", USER_PW)
    login(b, "bob", USER_PW)
    return {"alice": a, "bob": b, "alice_id": alice.id, "bob_id": bob.id, "ids": ids, "db": db}


def preview(client, name, content, status=200):
    data = content if isinstance(content, bytes) else content.encode("utf-8")
    r = client.post(f"{API}/import/preview", params={"filename": name}, content=data)
    assert r.status_code == status, r.text
    return r.json()


def statuses(p):
    return [e["status"] for e in p["entries"]]


# --- parsing ----------------------------------------------------------------------------------


def test_m3u_with_extinf_keeps_the_order_and_the_name():
    parsed = pio.parse(
        "x.m3u8",
        b"#EXTM3U\n#PLAYLIST:Road Trip\n#EXTINF:215,Nena - 99 Luftballons\nC:\\Music\\Nena\\99.mp3\n"
        b"#EXTINF:100,Just A Title\n/home/me/a.mp3\n\n#EXTVLCOPT:foo\nhttp://example.com/stream\n",
    )
    assert parsed.format == "m3u" and parsed.name == "Road Trip"
    assert [(e.artist, e.title, e.path) for e in parsed.entries] == [
        ("Nena", "99 Luftballons", "C:\\Music\\Nena\\99.mp3"),
        ("", "Just A Title", "/home/me/a.mp3"),
        ("", "http://example.com/stream", None),
    ]


def test_m3u_without_header_is_a_list_of_paths_named_after_the_file():
    parsed = pio.parse("Meine Liste.m3u", b"a/b.mp3\nfile:///home/me/My%20Song.mp3\n")
    assert parsed.name == "Meine Liste"
    assert [e.path for e in parsed.entries] == ["a/b.mp3", "/home/me/My Song.mp3"]


def test_old_m3u_in_windows_1252_is_read():
    parsed = pio.parse("old.m3u", "#EXTM3U\n#EXTINF:1,Björk - Café\nx.mp3\n".encode("cp1252"))
    assert (parsed.entries[0].artist, parsed.entries[0].title) == ("Björk", "Café")


def test_utf16_with_mark_is_read():
    parsed = pio.parse("u.m3u", "#EXTM3U\n#EXTINF:1,A - B\nx.mp3\n".encode("utf-16"))
    assert parsed.entries[0].title == "B"


@pytest.mark.parametrize(
    "text",
    [
        "Track Name,Artist Name(s),Album Name\nCreep,Radiohead,Pablo Honey\n",
        "Interpret;Titel\nRadiohead;Creep\n",
        "﻿Artist\tTitle\nRadiohead\tCreep\n",
        '"Track URI","Track Name","Artist Name(s)"\n"spotify:track:1","Creep","Radiohead"\n',
    ],
)
def test_csv_of_other_services(text):
    parsed = pio.parse("export.csv", text.encode("utf-8"))
    assert parsed.format == "csv"
    assert [(e.artist, e.title) for e in parsed.entries] == [("Radiohead", "Creep")]


def test_csv_without_the_columns_says_what_it_found():
    with pytest.raises(BadRequest, match=r"needs a column for the title and one for the artist \(found: Foo, Bar\)"):
        pio.parse("x.csv", b"Foo,Bar\n1,2\n")


def test_csv_that_cannot_be_read():
    huge = b"Title,Artist\n" + b'"' + b"x" * 200_000 + b'",A\n'
    with pytest.raises(BadRequest, match="damaged"):
        pio.parse("x.csv", huge)


def test_a_text_file_with_a_table_header_is_a_csv():
    assert pio.parse("liste.txt", b"Title,Artist\nA,B\n").format == "csv"
    assert pio.parse("liste.txt", b"a/b.mp3\n").format == "m3u"


XSPF = """<?xml version="1.0" encoding="UTF-8"?>
<playlist version="1" xmlns="http://xspf.org/ns/0/">
  <title>Mein Mix</title>
  <trackList>
    <track><location>file:///music/Nena/99.mp3</location><creator>Nena</creator><title>99 Luftballons</title></track>
    <track><identifier>https://musicbrainz.org/recording/0d9cd1d5-aaaa-4bbb-8ccc-123456789abc</identifier><title>X</title></track>
    <track></track>
  </trackList>
</playlist>"""


def test_xspf_with_names_paths_and_musicbrainz_ids():
    parsed = pio.parse("m.xspf", XSPF.encode())
    assert parsed.name == "Mein Mix" and parsed.format == "xspf"
    assert parsed.entries[0].path == "/music/Nena/99.mp3"
    assert parsed.entries[1].mbid == "0d9cd1d5-aaaa-4bbb-8ccc-123456789abc"
    assert len(parsed.entries) == 2


def test_xspf_with_entities_is_refused():
    bomb = '<?xml version="1.0"?><!DOCTYPE l [<!ENTITY a "aaaa">]><playlist><trackList/></playlist>'
    with pytest.raises(BadRequest, match="DOCTYPE"):
        pio.parse("m.xspf", bomb.encode())


def test_broken_and_foreign_xml():
    with pytest.raises(BadRequest, match="not valid XML"):
        pio.parse("m.xspf", b"<playlist><trackList>")
    with pytest.raises(BadRequest, match="does not look like a playlist"):
        pio.parse("m.xspf", b"<html><body/></html>")


def test_unreadable_files_get_a_message():
    with pytest.raises(BadRequest, match="empty"):
        pio.parse("a.m3u", b"  \n")
    with pytest.raises(BadRequest, match="does not look like a playlist"):
        pio.parse("a.mp3", b"ID3\x03\x00\x00\x00\x00\x00\x00binary")
    with pytest.raises(BadRequest, match="no tracks"):
        pio.parse("a.m3u", b"#EXTM3U\n#EXTINF:1,x\n")
    with pytest.raises(BadRequest, match="larger than 5 MB"):
        pio.parse("a.m3u", b"a\n" * 3_000_000)
    with pytest.raises(BadRequest, match="more than 20000 tracks"):
        pio.parse("a.m3u", b"a.mp3\n" * 20_001)


# --- matching ---------------------------------------------------------------------------------


def test_csv_matches_with_spelling_differences(world):
    p = preview(
        world["alice"],
        "mix.csv",
        "Track Name,Artist Name(s)\n"
        "Come Together - Remastered 2009,The Beatles\n"  # addition ignored: a guess
        "99 LUFTBALLONS,nena\n"  # case
        "Kickstart my heart,Mötley Crüe\n"  # umlauts
        "Human Behaviour,Bjork\n"  # accent dropped
        "Something (feat. Someone),Beatles\n"
        "Unknown Song,Nobody\n",
    )
    assert statuses(p) == ["unsure", "found", "found", "found", "unsure", "missing"]
    assert (p["found"], p["unsure"], p["missing"], p["total"]) == (3, 2, 1, 6)
    assert p["entries"][0]["track"]["title"] == "Come Together"
    assert p["entries"][5]["track"] is None and p["name"] == "mix"


def test_m3u_matches_by_the_last_parts_of_the_path_of_another_system(world):
    p = preview(
        world["alice"],
        "list.m3u8",
        "#EXTM3U\n"
        "C:\\Users\\x\\Music\\Beatles\\Abbey Road\\01 Come Together.mp3\n"
        "/home/y/music/Nena/99 Luftballons/01 99 Luftballons.mp3\n"
        "/elsewhere/Björk/Debut/01 Human Behaviour.mp3\n"
        "../../etc/passwd\n"
        "/mnt/Beatles/Abbey Road/02 Something.flac\n",  # same file, another format
    )
    assert statuses(p) == ["found", "found", "found", "missing", "unsure"]
    assert p["entries"][4]["track"]["title"] == "Something"
    assert p["entries"][3]["title"] == "passwd"


def test_a_file_name_that_many_tracks_share_needs_its_folder_or_the_tags(world):
    p = preview(
        world["alice"],
        "l.m3u",
        "/a/Misc/Other/01.mp3\n"  # folder decides
        "/a/Else/01.mp3\n"  # only the name: several tracks have it
        "#EXTINF:1,Zed - Alpha\n/a/Else/01.mp3\n",  # the tags decide
    )
    assert [e["track"]["title"] if e["track"] else None for e in p["entries"]] == ["Beta", "Alpha", "Alpha"]
    assert statuses(p) == ["found", "unsure", "found"]


def test_a_name_with_artist_and_title_in_the_file_name(world):
    p = preview(world["alice"], "l.m3u", "/x/Nena - 99 Luftballons.ogg\n")
    assert statuses(p) == ["unsure"] and p["entries"][0]["track"]["title"] == "99 Luftballons"


def test_xspf_matches_by_artist_and_title(world):
    p = preview(world["alice"], "m.xspf", XSPF)
    assert p["name"] == "Mein Mix" and statuses(p) == ["found", "missing"]


def test_entries_keep_their_order_and_repeat(world):
    p = preview(
        world["alice"], "m.csv", "Title,Artist\nSomething,The Beatles\nHeroes,David Bowie\nSomething,The Beatles\n"
    )
    assert [e["title"] for e in p["entries"]] == ["Something", "Heroes", "Something"]
    assert statuses(p) == ["found"] * 3


def test_a_track_whose_file_is_missing_is_not_found(world, db):
    from sqlalchemy import update

    with db.write() as conn:
        conn.execute(update(tracks).where(tracks.c.title == "Heroes").values(missing_since=1))
    p = preview(world["alice"], "m.csv", "Title,Artist\nHeroes,David Bowie\n")
    assert statuses(p) == ["missing"]


def test_a_big_list_matches_in_one_go(world):
    rows = "".join(f"Song {i},Artist {i}\n" for i in range(5000)) + "Something,The Beatles\n"
    p = preview(world["alice"], "big.csv", "Title,Artist\n" + rows)
    assert p["total"] == 5001 and p["found"] == 1 and p["missing"] == 5000


# --- the endpoints ----------------------------------------------------------------------------


def test_import_makes_a_private_playlist_of_the_callers_in_order(world):
    ids = world["ids"]
    r = world["alice"].post(
        f"{API}/import",
        json={"name": "  Aus Datei ", "track_ids": [ids["Heroes"], ids["Something"], ids["Heroes"]]},
    )
    assert r.status_code == 201
    out = r.json()
    assert out["name"] == "Aus Datei" and out["visibility"] == "private" and out["role"] == "owner"
    assert out["owner"]["username"] == "alice" and out["item_count"] == 3
    items = world["alice"].get(f"{API}/{out['id']}/items").json()["items"]
    assert [i["track"]["title"] for i in items] == ["Heroes", "Something", "Heroes"]
    assert world["bob"].get(f"{API}/{out['id']}").status_code == 404  # his own list, private


def test_import_asks_for_tracks_and_a_name(world):
    assert world["alice"].post(f"{API}/import", json={"name": "x", "track_ids": []}).status_code == 422
    assert world["alice"].post(f"{API}/import", json={"name": "  ", "track_ids": [1]}).status_code == 400


def test_import_needs_a_login(world, make_client):
    anon = make_client()
    assert anon.post(f"{API}/import/preview", content=b"a").status_code == 401
    assert anon.post(f"{API}/import", json={"name": "x", "track_ids": [1]}).status_code == 401


def test_preview_errors_say_what_is_wrong(world):
    err = preview(world["alice"], "x.csv", "Foo,Bar\n1,2\n", status=400)
    assert "column for the title" in err["error"]["message"]
    err = preview(world["alice"], "x.m3u", b"\x00\x01\x02", status=400)
    assert "does not look like a playlist" in err["error"]["message"]


def test_preview_refuses_a_file_over_the_limit(world, monkeypatch):
    monkeypatch.setattr(pio, "MAX_BYTES", 100)
    preview(world["alice"], "x.m3u", b"a.mp3\n" * 50, status=400)
    big = world["alice"].post(f"{API}/import/preview", content=b"a" * 200, headers={"Content-Length": "200"})
    assert big.status_code == 400 and "larger than" in big.json()["error"]["message"]


def test_preview_saves_nothing(world):
    before = world["alice"].get(API).json()
    preview(world["alice"], "m.csv", "Title,Artist\nHeroes,David Bowie\n")
    assert world["alice"].get(API).json() == before


# --- export -----------------------------------------------------------------------------------


@pytest.fixture
def mine(world):
    ids = world["ids"]
    pl = (
        world["alice"]
        .post(
            API,
            json={
                "name": 'Road/Trip: "1"',
                "track_ids": [ids["Heroes"], ids["99 Luftballons"], ids["Human Behaviour"]],
            },
        )
        .json()
    )
    return pl["id"]


def test_m3u8_export_has_extinf_and_paths_relative_to_the_music_folder(world, mine):
    r = world["alice"].get(f"{API}/{mine}/export", params={"format": "m3u8"})
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("audio/x-mpegurl") and "utf-8" in r.headers["content-type"]
    assert "attachment" in r.headers["content-disposition"] and ".m3u8" in r.headers["content-disposition"]
    assert "/" not in r.headers["content-disposition"].split("filename=")[1].split(";")[0].strip('"')
    assert r.headers["cache-control"] == "no-store"
    lines = r.content.decode("utf-8").splitlines()
    assert lines[0] == "#EXTM3U" and lines[1] == '#PLAYLIST:Road/Trip: "1"'
    assert lines[2].startswith("#EXTINF:") and lines[2].endswith(",David Bowie - Heroes")
    assert lines[3] == "Remaster/Disc/01 Heroes.mp3"
    assert lines[5] == "Nena/99 Luftballons/01 99 Luftballons.mp3"
    assert lines[6].endswith("Björk - Human Behaviour")


def test_m3u8_export_imports_again(world, mine):
    body = world["alice"].get(f"{API}/{mine}/export").content
    p = preview(world["alice"], "again.m3u8", body)
    assert statuses(p) == ["found"] * 3 and p["name"] == 'Road/Trip: "1"'
    assert [e["track"]["title"] for e in p["entries"]] == ["Heroes", "99 Luftballons", "Human Behaviour"]


def test_csv_export_has_artist_title_album_and_seconds(world, mine):
    r = world["alice"].get(f"{API}/{mine}/export", params={"format": "csv"})
    assert r.status_code == 200 and r.content.startswith(b"\xef\xbb\xbf")
    rows = list(csv.reader(io.StringIO(r.content.decode("utf-8-sig"))))
    assert rows[0] == ["Artist", "Title", "Album", "Duration"]
    assert rows[1][:3] == ["David Bowie", "Heroes", "Heroes"] and rows[1][3].isdigit()
    assert rows[3][:3] == ["Björk", "Human Behaviour", "Debut"]


def test_csv_export_imports_again(world, mine):
    body = world["alice"].get(f"{API}/{mine}/export", params={"format": "csv"}).content
    assert statuses(preview(world["alice"], "again.csv", body)) == ["found"] * 3


def test_csv_export_defuses_formulas_and_import_takes_them_back():
    rows = [type("R", (), {"artist_name": "=1+1", "title": "-x", "album": "@a", "duration_ms": 1500, "rel_path": "x"})]
    text = pio.export_csv(rows).decode("utf-8-sig")
    assert "'=1+1" in text and "'-x" in text and "'@a" in text
    parsed = pio.parse("x.csv", pio.export_csv(rows))
    assert (parsed.entries[0].artist, parsed.entries[0].title) == ("=1+1", "-x")


def test_export_of_a_shared_and_a_public_playlist_but_not_of_a_private_one(world, mine):
    bob = world["bob"]
    assert bob.get(f"{API}/{mine}/export").status_code == 404
    world["alice"].put(f"{API}/{mine}/shares/{world['bob_id']}", json={"role": "viewer"})
    assert bob.get(f"{API}/{mine}/export").status_code == 200
    assert world["alice"].get(f"{API}/999999/export").status_code == 404
    assert world["alice"].get(f"{API}/{mine}/export", params={"format": "pdf"}).status_code == 422


def test_export_leaves_out_missing_files_and_placeholders(world, mine, db):
    from sqlalchemy import update

    world["alice"].post(f"{API}/{mine}/items", json={"local_refs": ["dev1.1"]})
    with db.write() as conn:
        conn.execute(update(tracks).where(tracks.c.title == "Heroes").values(missing_since=1))
    lines = world["alice"].get(f"{API}/{mine}/export").content.decode().splitlines()
    assert [ln for ln in lines if not ln.startswith("#")] == [
        "Nena/99 Luftballons/01 99 Luftballons.mp3",
        "Björk/Debut/01 Human Behaviour.mp3",
    ]


def test_file_names_for_the_download():
    assert pio.file_name('a/b\\c:d*"e', "csv") == "a b c d e.csv"
    assert pio.file_name("...", "m3u8") == "playlist.m3u8"
    assert pio.file_name("Café ☕", "m3u8") == "Café ☕.m3u8"


def test_several_music_folders_keep_the_folders_name_in_the_path(world, db, settings):
    from audium.services import roots

    other = settings.music_dir / "second"
    other.mkdir()
    with db.write() as conn:
        roots.add_root(conn, settings, str(other))
    with db.read() as conn:
        _rows, prefixes = pio.export_rows(conn, 0)
    assert len(prefixes) == 2 and set(prefixes.values()) == {"lib", "second"}
    text = pio.export_m3u8(
        "x",
        [
            type(
                "R",
                (),
                {
                    "duration_ms": 2000,
                    "artist_name": "A",
                    "title": "T",
                    "rel_path": "a/b.mp3",
                    "root_id": next(iter(prefixes)),
                },
            )
        ],
        prefixes,
    )
    assert text.decode().splitlines()[3].endswith("/a/b.mp3")


# --- a file as the browser sends it -------------------------------------------------------------

EXPORTIFY = (
    "Track URI,Track Name,Album Name,Artist URI(s),Artist Name(s),Release Date,Duration (ms),Popularity,"
    "Added By,Added At,Genres,Record Label\n"
    'spotify:track:1,Come Together,Abbey Road,spotify:artist:a,The Beatles,1969-09-26,259946,80,u,2020-01-01T00:00:00Z,"rock,pop",Apple\n'
    "spotify:track:2,99 Luftballons,99 Luftballons,spotify:artist:b,Nena,1983,233000,70,u,2020-01-01T00:00:00Z,,EMI\n"
    "spotify:track:3,Not In Library,Nope,spotify:artist:c,Nobody,2000,1000,1,u,2020-01-01T00:00:00Z,,\n"
)


@pytest.mark.parametrize("content_type", ["text/csv", "application/vnd.ms-excel", "application/octet-stream", ""])
def test_exportify_file_is_matched_whatever_content_type_the_browser_sends(world, content_type):
    headers = (
        {"Content-Type": content_type, "X-Requested-With": "audium"} if content_type else {"X-Requested-With": "audium"}
    )
    r = world["alice"].post(
        f"{API}/import/preview",
        params={"filename": "Liked_Songs.csv"},
        content=EXPORTIFY.encode("utf-8"),
        headers=headers,
    )
    assert r.status_code == 200, r.text
    p = r.json()
    assert p["format"] == "csv" and p["total"] == 3
    assert statuses(p) == ["found", "found", "missing"]
