"""The conflict detection query: every conflict type in one round trip.

Overlap rule (half-open intervals): an existing class c overlaps the candidate
[s, e) iff  c.start_at < e AND c.end_at > s.  Touching ends (11:00 / 11:00) do
not overlap. The class being edited is excluded by id.

Each branch is served by an index: (room_id, start_at, end_at),
(instructor_id, start_at, end_at) and enrollments (student_id, class_id).
"""

from __future__ import annotations

from datetime import datetime

from psycopg import Connection

DETECT_CONFLICTS_SQL = """
WITH cand AS (
  SELECT %(start_at)s::timestamp AS s,
         %(end_at)s::timestamp   AS e,
         COALESCE(%(exclude_id)s::int, -1) AS exclude_id
)
SELECT 1 AS ord, 'room' AS type, r.id AS resource_id, r.name AS resource_name,
       c.id AS class_id, c.course_name, c.start_at, c.end_at, NULL::int AS capacity
FROM classes c
JOIN rooms r ON r.id = c.room_id, cand
WHERE c.room_id = %(room_id)s
  AND c.start_at < cand.e AND c.end_at > cand.s
  AND c.id <> cand.exclude_id

UNION ALL
SELECT 2, 'instructor', i.id, i.name, c.id, c.course_name, c.start_at, c.end_at, NULL
FROM classes c
JOIN instructors i ON i.id = c.instructor_id, cand
WHERE c.instructor_id = %(instructor_id)s
  AND c.start_at < cand.e AND c.end_at > cand.s
  AND c.id <> cand.exclude_id

UNION ALL
SELECT 3, 'student', st.id, st.name, c.id, c.course_name, c.start_at, c.end_at, NULL
FROM enrollments en
JOIN classes  c  ON c.id  = en.class_id
JOIN students st ON st.id = en.student_id, cand
WHERE en.student_id = ANY(%(student_ids)s::int[])
  AND c.start_at < cand.e AND c.end_at > cand.s
  AND c.id <> cand.exclude_id

UNION ALL
-- Capacity: enrolled count must be <= capacity (equal is allowed).
SELECT 4, 'capacity', r.id, r.name, NULL, NULL, NULL, NULL, r.capacity
FROM rooms r
WHERE r.id = %(room_id)s
  AND cardinality(%(student_ids)s::int[]) > r.capacity

ORDER BY ord, resource_name, start_at
"""


def detect(
    conn: Connection,
    *,
    room_id: int,
    instructor_id: int,
    student_ids: list[int],
    start_at: datetime,
    end_at: datetime,
    exclude_id: int | None,
) -> list[dict]:
    return conn.execute(
        DETECT_CONFLICTS_SQL,
        {
            "room_id": room_id,
            "instructor_id": instructor_id,
            "student_ids": student_ids,
            "start_at": start_at,
            "end_at": end_at,
            "exclude_id": exclude_id,
        },
    ).fetchall()
