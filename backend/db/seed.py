"""Recreate the schema and load demo data relative to the current week.

    python -m db.seed            # uses DATABASE_URL (default: the docker compose DB)

Idempotent: schema.sql drops and recreates every table, then this inserts fresh rows.
Dates are relative to Monday of the current week, so /schedule never opens empty.
The six demo scenarios in the README are built into this data.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from pathlib import Path

import psycopg

from app.config import database_url

SCHEMA = Path(__file__).with_name("schema.sql")

ROOMS = [("A101", 30), ("B204", 12), ("Lab 3", 8), ("Auditorium", 100)]
INSTRUCTORS = ["Dr. Patel", "Mr. Okafor", "Ms. Lin", "Prof. García"]
STUDENTS = [
    "Ava Chen", "Ben Carter", "Chloe Nguyen", "Diego Ramos", "Ella Johnson",
    "Farah Khan", "Gabe Wilson", "Hana Sato", "Isaac Brown", "Jade Kim",
    "Kofi Mensah", "Lena Fischer", "Marco Rossi", "Nora Ali",
]  # fmt: skip

# (course, chapter, weekday 0=Mon, start, end, room, instructor, students)
CLASSES = [
    # Monday
    ("English Literature", "Unit 4: Poetry", 0, "08:30", "09:45", "A101", "Ms. Lin",
     ["Ava Chen", "Ben Carter", "Gabe Wilson", "Hana Sato", "Isaac Brown"]),
    # Scenarios 1 and 2: B204 is booked 10:00-11:30.
    ("Algebra I", "Ch. 3: Linear equations", 0, "10:00", "11:30", "B204", "Dr. Patel",
     ["Chloe Nguyen", "Diego Ramos", "Ella Johnson", "Farah Khan"]),
    ("World History", "The Silk Road", 0, "13:00", "14:30", "Auditorium", "Prof. García",
     ["Ava Chen", "Ben Carter", "Chloe Nguyen", "Diego Ramos", "Ella Johnson",
      "Farah Khan", "Gabe Wilson", "Hana Sato", "Isaac Brown", "Jade Kim"]),
    # Tuesday
    # Scenario 3: Ms. Lin, Ava and Ben are all busy 09:00-10:30.
    ("Chemistry", "Ch. 5: Reaction rates", 1, "09:00", "10:30", "Lab 3", "Ms. Lin",
     ["Ava Chen", "Ben Carter", "Jade Kim"]),
    ("Geometry", "Ch. 2: Triangles", 1, "11:00", "12:00", "B204", "Dr. Patel",
     ["Kofi Mensah", "Lena Fischer", "Marco Rossi"]),
    ("Computer Science", "Intro to recursion", 1, "13:00", "14:30", "Lab 3", "Mr. Okafor",
     ["Chloe Nguyen", "Diego Ramos", "Ella Johnson", "Farah Khan", "Isaac Brown", "Nora Ali"]),
    # Wednesday
    # Scenario 5: edit Biology's chapter only -> no self-conflict.
    ("Biology", "Ch. 2: Cells", 2, "13:00", "14:00", "A101", "Prof. García",
     ["Gabe Wilson", "Hana Sato", "Isaac Brown", "Jade Kim", "Kofi Mensah", "Lena Fischer"]),
    # Scenario 6: Physics has 13 students; moving it to B204 (capacity 12) fails.
    # It is also adjacent to Biology in A101 (13:00-14:00, then 14:00-15:00): allowed.
    ("Physics", "Ch. 7: Momentum", 2, "14:00", "15:00", "A101", "Dr. Patel",
     [s for s in STUDENTS if s != "Nora Ali"]),
    # Thursday and Friday, so the rest of the week has classes too.
    ("Spanish I", "Lección 6", 3, "09:00", "10:00", "B204", "Mr. Okafor",
     ["Ava Chen", "Chloe Nguyen", "Ella Johnson", "Gabe Wilson", "Isaac Brown"]),
    ("Art & Design", "Colour theory", 4, "10:00", "11:30", "Auditorium", "Ms. Lin",
     ["Ben Carter", "Diego Ramos", "Farah Khan", "Hana Sato", "Jade Kim",
      "Lena Fischer", "Marco Rossi", "Nora Ali"]),
]  # fmt: skip

# Added only when the seed runs on a weekend, so "today" never opens empty.
WEEKEND_CLASS = ("Study Hall", "Open revision", "10:00", "12:00", "Auditorium",
                 "Prof. García", ["Ava Chen", "Ben Carter"])  # fmt: skip


def week_monday(today: date | None = None) -> date:
    today = today or date.today()
    return today - timedelta(days=today.weekday())


def at(day: date, hhmm: str) -> datetime:
    return datetime.combine(day, time.fromisoformat(hhmm))


def seed(conn: psycopg.Connection, today: date | None = None) -> None:
    today = today or date.today()
    monday = week_monday(today)
    with conn.transaction():
        conn.execute(SCHEMA.read_text(encoding="utf-8"))

        def insert_names(sql: str, rows: list[tuple]) -> dict[str, int]:
            return {row[0]: _first(conn.execute(sql, row).fetchone()) for row in rows}

        room_ids = insert_names(
            "INSERT INTO rooms (name, capacity) VALUES (%s, %s) RETURNING id", ROOMS
        )
        instructor_ids = insert_names(
            "INSERT INTO instructors (name) VALUES (%s) RETURNING id",
            [(n,) for n in INSTRUCTORS],
        )
        student_ids = insert_names(
            "INSERT INTO students (name) VALUES (%s) RETURNING id", [(n,) for n in STUDENTS]
        )

        rows = [(c, ch, monday + timedelta(days=wd), s, e, r, i, st)
                for c, ch, wd, s, e, r, i, st in CLASSES]  # fmt: skip
        if today.weekday() >= 5:
            c, ch, s, e, r, i, st = WEEKEND_CLASS
            rows.append((c, ch, today, s, e, r, i, st))

        for course, chapter, day, start, end, room, instructor, students in rows:
            class_id = _first(conn.execute(
                """INSERT INTO classes
                     (course_name, chapter, room_id, instructor_id, start_at, end_at)
                   VALUES (%s, %s, %s, %s, %s, %s) RETURNING id""",
                (course, chapter, room_ids[room], instructor_ids[instructor],
                 at(day, start), at(day, end)),
            ).fetchone())  # fmt: skip
            with conn.cursor() as cur:
                cur.executemany(
                    "INSERT INTO enrollments (class_id, student_id) VALUES (%s, %s)",
                    [(class_id, student_ids[s]) for s in students],
                )


def _first(row):
    """First column of a row, whether the connection returns tuples or dicts."""
    return next(iter(row.values())) if isinstance(row, dict) else row[0]


def main() -> None:
    with psycopg.connect(database_url()) as conn:
        seed(conn)
        counts = conn.execute(
            """SELECT (SELECT count(*) FROM rooms), (SELECT count(*) FROM instructors),
                      (SELECT count(*) FROM students), (SELECT count(*) FROM classes),
                      (SELECT count(*) FROM enrollments)"""
        ).fetchone()
    print(
        "Seeded rooms={}, instructors={}, students={}, classes={}, enrollments={} "
        "(week of {})".format(*counts, week_monday())
    )


if __name__ == "__main__":
    main()
