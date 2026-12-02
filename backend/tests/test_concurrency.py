"""Check-then-write must be atomic: concurrent saves can't both pass the check.

The scenario uses a *student* conflict on purpose. Each attempt is in a different
room with a different instructor, so the database exclusion constraints can't
help; only the row locks taken in services/classes.py stop the race.
"""

from __future__ import annotations

import threading

from app.errors import ConflictError
from app.schemas import ClassIn
from app.services.classes import create_class

from .conftest import at, connect

ATTEMPTS = 8


def test_concurrent_saves_sharing_a_student_exactly_one_wins(conn, ref):
    rooms = [
        conn.execute(
            "INSERT INTO rooms (name, capacity) VALUES (%s, 10) RETURNING id", (f"R{i}",)
        ).fetchone()["id"]
        for i in range(ATTEMPTS)
    ]
    instructors = [
        conn.execute(
            "INSERT INTO instructors (name) VALUES (%s) RETURNING id", (f"T{i}",)
        ).fetchone()["id"]
        for i in range(ATTEMPTS)
    ]
    student = ref.students["Ava Chen"]

    barrier = threading.Barrier(ATTEMPTS)
    results: list[str] = []
    lock = threading.Lock()

    def attempt(i: int) -> None:
        data = ClassIn(
            course_name=f"Race {i}",
            room_id=rooms[i],
            instructor_id=instructors[i],
            start_at=at("10:00"),
            end_at=at("11:00"),
            student_ids=[student],
        )
        with connect() as c:
            barrier.wait()
            try:
                create_class(c, data)
                outcome = "created"
            except ConflictError:
                outcome = "conflict"
        with lock:
            results.append(outcome)

    threads = [threading.Thread(target=attempt, args=(i,)) for i in range(ATTEMPTS)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=30)

    assert sorted(results) == ["conflict"] * (ATTEMPTS - 1) + ["created"]
    enrolled = conn.execute(
        "SELECT count(*) AS n FROM enrollments WHERE student_id = %s", (student,)
    ).fetchone()["n"]
    assert enrolled == 1
