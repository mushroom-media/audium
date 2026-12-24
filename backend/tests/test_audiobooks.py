import subprocess

import pytest
from sqlalchemy import select, update

from audium.db.schema import albums, chapters, library_roots, tracks
from audium.scanner import scan as scan_module
from audium.scanner.tags import _chapters
from audium.services import audiobooks
from tests.conftest import USER_PW, create_user, login, tags

CHAPTER_MARKS = ";FFMETADATA1\n" + "".join(
    f"[CHAPTER]\nTIMEBASE=1/1000\nSTART={start}\nEND={end}\ntitle={title}\n"
    for title, start, end in (("Eins", 0, 1000), ("Zwei", 1000, 3000))
)


@pytest.fixture(scope="session")
def chaptered(tmp_path_factory):
    """A 3 s file with two chapter marks (ffmpeg writes them like an audiobook tool does)."""
    folder = tmp_path_factory.mktemp("chapters")
    (folder / "marks.txt").write_text(CHAPTER_MARKS)
    plain = folder / "plain.m4a"
    out = folder / "chapters.m4a"
    run = ["ffmpeg", "-v", "error", "-y"]
    subprocess.run([*run, "-f", "lavfi", "-i", "sine=duration=3", "-c:a", "aac", "-b:a", "32k", str(plain)], check=True)
    subprocess.run(
        [*run, "-i", str(plain), "-i", str(folder / "marks.txt"), "-map_metadata", "1", "-map_chapters", "1"]
        + ["-c", "copy", "-f", "ipod", str(out)],
        check=True,
    )
    return out


def _kinds(db):
    with db.read() as conn:
        return {r.title: r.kind for r in conn.execute(select(albums.c.title, albums.c.kind))}


def _chapters_of(db, rel_path):
    with db.read() as conn:
        return conn.execute(
            select(chapters.c.title, chapters.c.start_ms, chapters.c.end_ms)
            .join(tracks, tracks.c.id == chapters.c.track_id)
            .where(tracks.c.rel_path == rel_path)
            .order_by(chapters.c.position)
        ).all()


# --- which albums are audiobooks -----------------------------------------------------------


def test_everything_is_music_by_default(library, db):
    library.add("A/1.mp3", tags("One", album="Songs"))
    library.scan()
    assert _kinds(db) == {"Songs": "music"}


@pytest.mark.parametrize("genre", ["Audiobook", "Hörbuch", "hoerbuch"])
def test_the_genre_makes_an_audiobook(library, db, genre):
    library.add("A/1.mp3", tags("One", album="Book", genre=genre))
    library.add("B/1.mp3", tags("Two", album="Songs", genre="Rock"))
    library.scan()
    assert _kinds(db) == {"Book": "audiobook", "Songs": "music"}


def test_an_m4b_file_makes_an_audiobook(library, db):
    library.add("A/Book.m4b", tags("One", album="Book"), fmt="m4a")
    library.add("B/1.m4a", tags("Two", album="Songs"))
    library.scan()
    assert _kinds(db) == {"Book": "audiobook", "Songs": "music"}


def test_a_folder_marked_as_audiobooks_makes_audiobooks_of_its_albums(library, db):
    library.add("A/1.mp3", tags("One", album="Book"))
    library.scan()
    root_id = library.ensure_root()
    with db.write() as conn:
        audiobooks.set_root_kind(conn, root_id, "audiobook")
    assert _kinds(db) == {"Book": "audiobook"}  # at once, without a scan
    library.scan(force=True)
    assert _kinds(db) == {"Book": "audiobook"}
    with db.write() as conn:
        audiobooks.set_root_kind(conn, root_id, "music")
    assert _kinds(db) == {"Book": "music"}


def test_the_detection_follows_the_files(library, db):
    path = library.add("A/1.mp3", tags("One", album="Book", genre="Audiobook"))
    library.scan()
    assert _kinds(db) == {"Book": "audiobook"}
    path.unlink()
    library.add("A/1.mp3", tags("One", album="Book", genre="Rock"))
    library.scan(force=True)
    assert _kinds(db) == {"Book": "music"}


def test_a_hand_made_decision_survives_scans_and_can_be_given_back(library, db):
    library.add("A/1.mp3", tags("One", album="Book", genre="Audiobook"))
    library.add("B/1.mp3", tags("Two", album="Songs"))
    library.scan()
    with db.write() as conn:
        for album_id, title in [(r.id, r.title) for r in conn.execute(select(albums.c.id, albums.c.title))]:
            audiobooks.set_album_kind(conn, album_id, "music" if title == "Book" else "audiobook")
    library.scan(force=True)
    assert _kinds(db) == {"Book": "music", "Songs": "audiobook"}
    with db.write() as conn:
        for album_id in [r.id for r in conn.execute(select(albums.c.id))]:
            audiobooks.set_album_kind(conn, album_id, None)
    assert _kinds(db) == {"Book": "audiobook", "Songs": "music"}


def test_an_album_with_no_present_track_keeps_its_kind(library, db):
    library.add("A/1.mp3", tags("One", album="Book", genre="Audiobook"))
    library.scan()
    with db.write() as conn:
        conn.execute(update(tracks).values(missing_since=1))
        audiobooks.refresh_kinds(conn)
    assert _kinds(db) == {"Book": "audiobook"}


def test_unknown_album_and_kind_are_refused(db):
    from audium.errors import BadRequest, NotFound

    with db.write() as conn:
        with pytest.raises(NotFound):
            audiobooks.set_album_kind(conn, 99, "music")
        with pytest.raises(BadRequest):
            audiobooks.check_kind("podcast")


# --- chapters ------------------------------------------------------------------------------


def test_the_chapters_of_an_m4b_are_read(library, db, chaptered):
    library.templates = {**library.templates, "chapters.m4a": chaptered}
    library.add("A/Book.m4b", tags("One", album="Book"), fmt="chapters.m4a")
    library.add("B/1.m4a", tags("Two", album="Songs"))
    library.scan()
    marks = _chapters_of(db, "A/Book.m4b")
    assert [(t, s) for t, s, _e in marks] == [("Eins", 0), ("Zwei", 1000)]
    assert marks[0][2] == 1000 and marks[1][2] >= 3000  # a chapter ends where the next begins
    assert _chapters_of(db, "B/1.m4a") == []
    with db.read() as conn:
        counts = dict(conn.execute(select(tracks.c.rel_path, tracks.c.chapter_count)).all())
    assert counts == {"A/Book.m4b": 2, "B/1.m4a": 0}


def test_changed_chapters_replace_the_old_ones(library, db, chaptered):
    library.templates = {**library.templates, "chapters.m4a": chaptered, "plain.m4a": library.templates["m4a"]}
    library.add("A/Book.m4b", tags("One", album="Book"), fmt="chapters.m4a")
    library.scan()
    assert len(_chapters_of(db, "A/Book.m4b")) == 2
    library.add("A/Book.m4b", tags("One", album="Book"), fmt="plain.m4a")
    library.scan(force=True)
    assert _chapters_of(db, "A/Book.m4b") == []


def test_an_m4b_from_before_the_migration_is_read_once_more(library, db, chaptered, monkeypatch):
    library.templates = {**library.templates, "chapters.m4a": chaptered}
    library.add("A/Book.m4b", tags("One", album="Book"), fmt="chapters.m4a")
    library.scan()
    with db.write() as conn:  # what 0034 leaves behind: chapters not read yet
        conn.execute(chapters.delete())
        conn.execute(update(tracks).values(chapter_count=None))
    assert library.scan().updated == 1
    assert len(_chapters_of(db, "A/Book.m4b")) == 2
    monkeypatch.setattr(scan_module, "read_file", lambda *a: pytest.fail("re-read"))
    stats = library.scan()
    assert (stats.unchanged, stats.updated) == (1, 0)


def test_deleting_a_track_deletes_its_chapters(library, db, chaptered):
    library.templates = {**library.templates, "chapters.m4a": chaptered}
    library.add("A/Book.m4b", tags("One", album="Book"), fmt="chapters.m4a")
    library.scan()
    with db.write() as conn:
        conn.execute(tracks.delete())
        assert conn.execute(select(chapters.c.track_id)).first() is None


class _Marks:
    def __init__(self, *marks):
        self.chapters = [type("C", (), {"start": s, "title": t})() for s, t in marks]


def test_chapter_marks_are_sorted_and_end_where_the_next_begins():
    audio = _Marks((10.0, "Two"), (0.0, "One"), (30.5, ""))
    assert _chapters(audio, 60_000) == [("One", 0, 10_000), ("Two", 10_000, 30_500), ("3", 30_500, 60_000)]


def test_no_marks_no_chapters_and_a_short_file_does_not_end_before_it_starts():
    assert _chapters(_Marks(), 1000) == []
    assert _chapters(object(), 1000) == []
    assert _chapters(_Marks((5.0, "Late")), 1000) == [("Late", 5000, 5000)]


# --- API -----------------------------------------------------------------------------------


def test_albums_say_what_they_are_and_an_admin_can_correct_it(library, db, admin_client, make_client):
    library.add("A/1.mp3", tags("One", album="Book", genre="Audiobook"))
    library.scan()
    album = admin_client.get("/api/v1/albums").json()["items"][0]
    assert album["kind"] == "audiobook"
    url = f"/api/v1/albums/{album['id']}/kind"
    assert admin_client.put(url, json={"kind": "music"}).json() == {"kind": "music", "manual": True}
    assert admin_client.get(f"/api/v1/albums/{album['id']}").json()["kind"] == "music"
    assert admin_client.put(url, json={"kind": None}).json() == {"kind": "audiobook", "manual": False}
    assert admin_client.put(url, json={"kind": "podcast"}).status_code == 422
    assert admin_client.put("/api/v1/albums/999/kind", json={"kind": "music"}).status_code == 404
    create_user(db, "user", USER_PW)
    other = make_client()
    login(other, "user", USER_PW)
    assert other.put(url, json={"kind": "music"}).status_code == 403


def test_the_chapters_of_a_track_come_from_the_api(library, db, admin_client, chaptered):
    library.templates = {**library.templates, "chapters.m4a": chaptered}
    library.add("A/Book.m4b", tags("One", album="Book"), fmt="chapters.m4a")
    library.add("B/1.m4a", tags("Two", album="Songs"))
    library.scan()
    with db.read() as conn:
        ids = {r.rel_path: r.id for r in conn.execute(select(tracks.c.id, tracks.c.rel_path))}
    body = admin_client.get(f"/api/v1/tracks/{ids['A/Book.m4b']}/chapters").json()
    assert [(c["position"], c["title"], c["start_ms"]) for c in body] == [(0, "Eins", 0), (1, "Zwei", 1000)]
    assert admin_client.get(f"/api/v1/tracks/{ids['B/1.m4a']}/chapters").json() == []
    assert admin_client.get("/api/v1/tracks/999/chapters").status_code == 404


def test_library_folders_have_a_kind(library, db, admin_client, settings):
    library.add("A/1.mp3", tags("One", album="Book"))
    library.scan()
    (settings.music_dir / "books").mkdir()
    r = admin_client.post("/api/v1/admin/roots", json={"path": str(settings.music_dir / "books"), "kind": "audiobook"})
    assert r.status_code == 201 and r.json()["kind"] == "audiobook"
    assert admin_client.post("/api/v1/admin/roots", json={"path": "x", "kind": "podcast"}).status_code == 422
    root = next(r for r in admin_client.get("/api/v1/admin/roots").json() if r["path"].endswith("lib"))
    assert root["kind"] == "music"
    url = f"/api/v1/admin/roots/{root['id']}"
    r = admin_client.patch(url, json={"kind": "audiobook"})
    assert r.status_code == 200 and r.json()["kind"] == "audiobook"
    assert admin_client.get("/api/v1/albums").json()["items"][0]["kind"] == "audiobook"
    assert admin_client.patch(url, json={"enabled": False}).json()["kind"] == "audiobook"
    assert admin_client.patch(url, json={}).status_code == 400
    with db.read() as conn:
        assert (
            conn.execute(select(library_roots.c.kind).where(library_roots.c.id == root["id"])).scalar() == "audiobook"
        )


def test_albums_can_be_listed_by_kind(library, db, admin_client):
    library.add("A/1.mp3", tags("One", album="Book", genre="Audiobook"))
    library.add("B/1.mp3", tags("Two", album="Songs"))
    library.scan()
    titles = lambda **q: [a["title"] for a in admin_client.get("/api/v1/albums", params=q).json()["items"]]  # noqa: E731
    assert titles(kind="audiobook") == ["Book"]
    assert titles(kind="music") == ["Songs"]
    assert sorted(titles()) == ["Book", "Songs"]
    assert admin_client.get("/api/v1/albums", params={"kind": "podcast"}).status_code == 422


def test_continue_listening_lists_started_books_with_their_place(library, db, admin_client):
    library.add("A/1.mp3", tags("One", album="Book", genre="Audiobook", track=1))
    library.add("A/2.mp3", tags("Two", album="Book", genre="Audiobook", track=2))
    library.add("B/1.mp3", tags("Song", album="Songs"))
    library.scan()
    with db.read() as conn:
        ids = {r.rel_path: r.id for r in conn.execute(select(tracks.c.id, tracks.c.rel_path))}
    api = "/api/v1"
    assert admin_client.get(f"{api}/audiobooks/continue").json() == []
    assert admin_client.put(f"{api}/tracks/{ids['A/1.mp3']}/progress", json={"position_ms": 4000}).status_code == 200
    assert admin_client.put(f"{api}/tracks/{ids['A/2.mp3']}/progress", json={"position_ms": 9000}).status_code == 200
    assert admin_client.put(f"{api}/tracks/{ids['B/1.mp3']}/progress", json={"position_ms": 1}).status_code == 200
    got = admin_client.get(f"{api}/audiobooks/continue").json()
    # One entry per book, the place of the newest bookmark; music has none.
    assert [(g["album"]["title"], g["track_id"], g["position_ms"]) for g in got] == [("Book", ids["A/2.mp3"], 9000)]
    assert admin_client.put(f"{api}/tracks/999/progress", json={"position_ms": 1}).status_code == 404
    assert admin_client.put(f"{api}/tracks/1/progress", json={"position_ms": -1}).status_code == 422


def test_the_settings_say_whether_the_library_has_audiobooks(library, db, admin_client):
    library.add("B/1.mp3", tags("Two", album="Songs"))
    library.scan()
    assert admin_client.get("/api/v1/auth/me/settings").json()["has_audiobooks"] is False
    library.add("A/1.mp3", tags("One", album="Book", genre="Audiobook"))
    library.scan()
    assert admin_client.get("/api/v1/auth/me/settings").json()["has_audiobooks"] is True


def test_the_audiobook_settings_default_to_on_and_all(admin_client):
    s = admin_client.get("/api/v1/auth/me/settings").json()
    assert (s["audiobooks"], s["home_kind"]) == ("on", "all")
    assert s["has_audiobooks"] is False
    changed = admin_client.patch("/api/v1/auth/me/settings", json={"audiobooks": "off", "home_kind": "audiobook"})
    assert (changed.json()["audiobooks"], changed.json()["home_kind"]) == ("off", "audiobook")
    assert admin_client.patch("/api/v1/auth/me/settings", json={"home_kind": "x"}).status_code == 422
