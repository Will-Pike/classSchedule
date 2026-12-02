"""Rooms, instructors and students: read-only lists, plus locking lookups used
while saving a class."""

from __future__ import annotations

from psycopg import Connection


def list_rooms(conn: Connection) -> list[dict]:
    return conn.execute("SELECT id, name, capacity FROM rooms ORDER BY name").fetchall()


def list_instructors(conn: Connection) -> list[dict]:
    return conn.execute("SELECT id, name FROM instructors ORDER BY name").fetchall()


def list_students(conn: Connection) -> list[dict]:
    return conn.execute("SELECT id, name FROM students ORDER BY name").fetchall()


# The lookups below double as existence checks and, with lock=True, take row
# locks that serialize concurrent saves touching the same room, instructor or
# student. Callers always lock in the same order (room -> instructor ->
# students by id) so two transactions can't deadlock.


def _for_update(lock: bool) -> str:
    return " FOR UPDATE" if lock else ""


def get_room(conn: Connection, room_id: int, *, lock: bool = False) -> dict | None:
    return conn.execute(
        "SELECT id, name, capacity FROM rooms WHERE id = %s" + _for_update(lock), (room_id,)
    ).fetchone()


def get_instructor(conn: Connection, instructor_id: int, *, lock: bool = False) -> dict | None:
    return conn.execute(
        "SELECT id, name FROM instructors WHERE id = %s" + _for_update(lock), (instructor_id,)
    ).fetchone()


def existing_student_ids(conn: Connection, ids: list[int], *, lock: bool = False) -> set[int]:
    if not ids:
        return set()
    rows = conn.execute(
        "SELECT id FROM students WHERE id = ANY(%s::int[]) ORDER BY id" + _for_update(lock),
        (ids,),
    ).fetchall()
    return {r["id"] for r in rows}
