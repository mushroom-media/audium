"""The players a user has used so far (table `devices`), for Settings > Devices.

The live part (online, what it plays, who steers it) lives in memory in api/devices.py; this
only remembers that a device exists, its name and when it was last connected, so a device that
is switched off shows as offline instead of vanishing.
"""

from typing import Any

from sqlalchemy import Connection, and_, delete, select, update

from audium.db.dialect import insert_for
from audium.db.engine import Database
from audium.db.schema import devices

KEEP_MS = 90 * 24 * 3600 * 1000  # a device not seen for this long is forgotten


class DeviceStore:
    """Writes from the device registry (called in a worker thread, see DeviceRegistry)."""

    def __init__(self, db: Database) -> None:
        self._db = db

    def seen(self, user_id: int, device_id: str, name: str, kind: str, at: int) -> None:
        with self._db.write(busy_timeout_ms=5000) as conn:
            stmt = insert_for(conn, devices).values(
                user_id=user_id, device_id=device_id, name=name, kind=kind, first_seen=at, last_seen=at
            )
            conn.execute(
                stmt.on_conflict_do_update(
                    index_elements=[devices.c.user_id, devices.c.device_id],
                    set_={"name": name, "kind": kind, "last_seen": at},
                )
            )

    def rename(self, user_id: int, device_id: str, name: str) -> None:
        with self._db.write(busy_timeout_ms=5000) as conn:
            conn.execute(
                update(devices)
                .where(and_(devices.c.user_id == user_id, devices.c.device_id == device_id))
                .values(name=name)
            )


def known(conn: Connection, user_id: int, now: int) -> list[dict[str, Any]]:
    """All devices of a user, newest first; forgets those not seen for KEEP_MS."""
    conn.execute(delete(devices).where(and_(devices.c.user_id == user_id, devices.c.last_seen < now - KEEP_MS)))
    rows = conn.execute(
        select(devices.c.device_id, devices.c.name, devices.c.kind, devices.c.first_seen, devices.c.last_seen)
        .where(devices.c.user_id == user_id)
        .order_by(devices.c.last_seen.desc())
    ).all()
    return [dict(r._mapping) for r in rows]


def forget(conn: Connection, user_id: int, device_id: str) -> bool:
    res = conn.execute(delete(devices).where(and_(devices.c.user_id == user_id, devices.c.device_id == device_id)))
    return res.rowcount > 0
