"""SQL for classes and enrollments. Functions take an open connection and never
manage transactions themselves; the service layer does that."""

from __future__ import annotations

from datetime import datetime

from psycopg import Connection

# One query serves the week view and the edit form. COUNT/GROUP BY gives the
# "12/30" enrolled figure on each card without an N+1 per class.
_SELECT_CLASSES = """
SELECT c.id, c.course_name, c.chapter, c.start_at, c.end_at,
       r.id AS room_id, r.name AS room_name, r.capacity AS room_capacity,
       i.id AS instructor_id, i.name AS instructor_name,
       COUNT(en.student_id)::int AS enrolled_count,
       COALESCE(array_agg(en.student_id ORDER BY en.student_id)
                FILTER (WHERE en.student_id IS NOT NULL), '{{}}') AS student_ids
FROM classes c
JOIN rooms r       ON r.id = c.room_id
JOIN instructors i ON i.id = c.instructor_id
LEFT JOIN enrollments en ON en.class_id = c.id
WHERE {where}
GROUP BY c.id, r.id, i.id
ORDER BY c.start_at, c.id
"""


def _shape(row: dict) -> dict:
    return {
        "id": row["id"],
        "course_name": row["course_name"],
        "chapter": row["chapter"],
        "start_at": row["start_at"],
        "end_at": row["end_at"],
        "room": {"id": row["room_id"], "name": row["room_name"], "capacity": row["room_capacity"]},
        "instructor": {"id": row["instructor_id"], "name": row["instructor_name"]},
        "enrolled_count": row["enrolled_count"],
        "student_ids": list(row["student_ids"]),
    }


def list_between(conn: Connection, start: datetime, end: datetime) -> list[dict]:
    """Classes starting in [start, end)."""
    sql = _SELECT_CLASSES.format(where="c.start_at >= %(start)s AND c.start_at < %(end)s")
    return [_shape(r) for r in conn.execute(sql, {"start": start, "end": end}).fetchall()]


def get(conn: Connection, class_id: int) -> dict | None:
    sql = _SELECT_CLASSES.format(where="c.id = %(id)s")
    row = conn.execute(sql, {"id": class_id}).fetchone()
    return _shape(row) if row else None


def lock(conn: Connection, class_id: int) -> bool:
    """Lock the class row for the rest of the transaction. False if it doesn't exist."""
    row = conn.execute("SELECT id FROM classes WHERE id = %s FOR UPDATE", (class_id,)).fetchone()
    return row is not None


def insert(conn: Connection, data: dict) -> int:
    row = conn.execute(
        """INSERT INTO classes (course_name, chapter, room_id, instructor_id, start_at, end_at)
           VALUES (%(course_name)s, %(chapter)s, %(room_id)s, %(instructor_id)s,
                   %(start_at)s, %(end_at)s)
           RETURNING id""",
        data,
    ).fetchone()
    return row["id"]


def update(conn: Connection, class_id: int, data: dict) -> None:
    conn.execute(
        """UPDATE classes
           SET course_name = %(course_name)s, chapter = %(chapter)s, room_id = %(room_id)s,
               instructor_id = %(instructor_id)s, start_at = %(start_at)s, end_at = %(end_at)s
           WHERE id = %(id)s""",
        {**data, "id": class_id},
    )


def replace_enrollments(conn: Connection, class_id: int, student_ids: list[int]) -> None:
    conn.execute("DELETE FROM enrollments WHERE class_id = %s", (class_id,))
    if student_ids:
        conn.execute(
            """INSERT INTO enrollments (class_id, student_id)
               SELECT %s, unnest(%s::int[])""",
            (class_id, student_ids),
        )


def delete(conn: Connection, class_id: int) -> bool:
    cur = conn.execute("DELETE FROM classes WHERE id = %s", (class_id,))
    return cur.rowcount > 0
