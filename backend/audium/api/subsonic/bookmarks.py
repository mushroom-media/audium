from audium.api.subsonic import ids, mapping
from audium.api.subsonic.routing import Call, endpoint
from audium.services import bookmarks


@endpoint("createBookmark")
def create_bookmark(call: Call) -> dict:
    track_id = ids.parse_one(call.require("id"), ids.TRACK)
    with call.db.write() as conn:
        bookmarks.save(conn, call.user.id, track_id, call.int("position", 0, 0) or 0, call.get("comment"))
    return {}


@endpoint("getBookmarks")
def get_bookmarks(call: Call) -> dict:
    with call.db.read() as conn:
        rows = bookmarks.listing(conn, call.user.id)
        entries = {e["id"]: e for e in mapping.songs(conn, call.user, [r.track_id for r in rows])}
    out = []
    for r in rows:
        entry = entries.get(ids.make(ids.TRACK, r.track_id))
        if entry is None:  # the track is gone from the library
            continue
        item = {
            "position": r.position_ms,
            "username": call.user.username,
            "created": mapping.iso(r.created_at),
            "changed": mapping.iso(r.updated_at),
            "entry": entry,
        }
        if r.comment:
            item["comment"] = r.comment
        out.append(item)
    return {"bookmarks": {"bookmark": out}}


@endpoint("deleteBookmark")
def delete_bookmark(call: Call) -> dict:
    track_id = ids.parse_one(call.require("id"), ids.TRACK)
    with call.db.write() as conn:
        bookmarks.delete_one(conn, call.user.id, track_id)
    return {}
