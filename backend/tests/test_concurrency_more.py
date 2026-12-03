"""Review §4.3: more races against the lock -> detect -> write transaction.

Races are not deterministic, so each scenario runs several rounds inside the test.
Every thread records an outcome; anything other than the expected domain errors
(e.g. ExclusionViolation, DeadlockDetected, a 500-style exception) is recorded as
"error:<ExceptionName>" and fails the test.
"""

from __future__ import annotations

import threading
import time
from collections import Counter
from collections.abc import Callable

from app.errors import ConflictError, NotFoundError
from app.schemas import ClassIn
from app.services.classes import create_class, delete_class, update_class

from .conftest import at, connect

ROUNDS = 3


def reset_classes(conn) -> None:
    conn.execute("TRUNCATE enrollments, classes RESTART IDENTITY CASCADE")


def add_rows(conn, table: str, prefix: str, n: int, capacity: bool = False) -> list[int]:
    ids = []
    for i in range(n):
        if capacity:
            sql, args = (
                "INSERT INTO rooms (name, capacity) VALUES (%s, 50) RETURNING id",
                (f"{prefix}{i}",),
            )
        else:
            sql, args = f"INSERT INTO {table} (name) VALUES (%s) RETURNING id", (f"{prefix}{i}",)
        ids.append(conn.execute(sql, args).fetchone()["id"])
    return ids


def race(jobs: list[Callable[[object], str]], timeout: float = 30) -> list[str]:
    """Run each job on its own connection, released together by a barrier."""
    barrier = threading.Barrier(len(jobs))
    results: list[str | None] = [None] * len(jobs)

    def run(i: int) -> None:
        with connect() as c:
            barrier.wait()
            try:
                results[i] = jobs[i](c)
            except ConflictError:
                results[i] = "conflict"
            except NotFoundError:
                results[i] = "not_found"
            except Exception as exc:  # anything else would be a 500 in the API
                results[i] = f"error:{type(exc).__name__}"

    threads = [threading.Thread(target=run, args=(i,)) for i in range(len(jobs))]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=timeout)
    assert all(not t.is_alive() for t in threads), "a thread hung (possible lock wait)"
    return [r or "error:NoResult" for r in results]


def klass(room: int, instructor: int, students: list[int], start="10:00", end="11:00", name="X"):
    return ClassIn(
        course_name=name,
        room_id=room,
        instructor_id=instructor,
        start_at=at(start),
        end_at=at(end),
        student_ids=students,
    )


def errors(results: list[str]) -> list[str]:
    return [r for r in results if r.startswith("error:")]


# ---- R-1 / R-2: same room, same instructor ----------------------------------


def test_r1_same_room_exactly_one_wins_and_no_500(conn, ref):
    n = 8
    instructors = add_rows(conn, "instructors", "T", n)
    students = add_rows(conn, "students", "S", n)
    room = ref.rooms["A101"]
    for _ in range(ROUNDS):
        reset_classes(conn)
        jobs = [
            (lambda c, i=i: create_class(c, klass(room, instructors[i], [students[i]])) and "ok")
            for i in range(n)
        ]
        results = race(jobs)
        assert errors(results) == []
        assert Counter(results) == {"ok": 1, "conflict": n - 1}


def test_r2_same_instructor_exactly_one_wins(conn, ref):
    n = 8
    rooms = add_rows(conn, "rooms", "R", n, capacity=True)
    instructor = ref.instructors["Ms. Lin"]
    for _ in range(ROUNDS):
        reset_classes(conn)
        jobs = [
            (lambda c, i=i: create_class(c, klass(rooms[i], instructor, [])) and "ok")
            for i in range(n)
        ]
        results = race(jobs)
        assert errors(results) == []
        assert Counter(results) == {"ok": 1, "conflict": n - 1}


# ---- R-3: two updates into the same slot ------------------------------------


def test_r3_two_updates_into_the_same_slot_exactly_one_wins(conn, ref, create):
    room = ref.rooms["B204"]
    for _ in range(ROUNDS * 3):
        reset_classes(conn)
        a = create(course="A", start="08:00", end="09:00", room="A101", instructor="Dr. Patel")
        b = create(course="B", start="13:00", end="14:00", room="Lab 3", instructor="Mr. Okafor")
        jobs = [
            lambda c, a=a: update_class(c, a["id"], klass(room, a["instructor"]["id"], []))
            and "ok",
            lambda c, b=b: update_class(c, b["id"], klass(room, b["instructor"]["id"], []))
            and "ok",
        ]
        results = race(jobs)
        assert errors(results) == []
        assert sorted(results) == ["conflict", "ok"]


# ---- R-4: update vs delete of the same class --------------------------------


def test_r4_concurrent_update_and_delete_never_500(conn, ref, create):
    seen: Counter = Counter()
    for _ in range(20):
        reset_classes(conn)
        c0 = create(start="10:00", end="11:00", room="A101", students=["Ava Chen"])
        cid = c0["id"]
        upd = klass(
            ref.rooms["B204"],
            ref.instructors["Dr. Patel"],
            [ref.students["Ben Carter"]],
            name="Renamed",
        )

        def do_update(c, cid=cid, upd=upd):
            update_class(c, cid, upd)
            return "200"

        def do_delete(c, cid=cid):
            delete_class(c, cid)
            return "204"

        results = race([do_update, do_delete])
        seen[tuple(results)] += 1
        assert errors(results) == [], results
        assert results[1] == "204", "the delete always finds the row (update never removes it)"
        assert results[0] in ("200", "not_found")
        # Consistent end state: the class and its enrollments are gone.
        left = conn.execute("SELECT count(*) AS n FROM classes WHERE id = %s", (cid,)).fetchone()
        orphans = conn.execute(
            "SELECT count(*) AS n FROM enrollments WHERE class_id = %s", (cid,)
        ).fetchone()
        assert (left["n"], orphans["n"]) == (0, 0)
    print(f"\nR-4 outcomes (update, delete) over 20 rounds: {dict(seen)}")


# ---- R-5: deadlock probe ----------------------------------------------------


def test_r5_no_deadlock_with_opposite_student_orders_and_mixed_writes(conn, ref):
    rooms = add_rows(conn, "rooms", "DR", 2, capacity=True)
    teachers = add_rows(conn, "instructors", "DT", 4)
    s1, s2, s3 = (ref.students[n] for n in ("Ava Chen", "Ben Carter", "Chloe Nguyen"))
    outcomes: Counter = Counter()
    for _ in range(50):
        reset_classes(conn)
        x = create_class(conn, klass(rooms[0], teachers[2], [s3], start="15:00", end="16:00"))
        y = create_class(conn, klass(rooms[1], teachers[3], [], start="16:00", end="17:00"))
        jobs = [
            lambda c: create_class(c, klass(rooms[0], teachers[0], [s1, s2])) and "ok",
            lambda c: create_class(c, klass(rooms[1], teachers[1], [s2, s1])) and "ok",
            # Updates take the class lock first, then the same room/student locks.
            lambda c, x=x: update_class(c, x["id"], klass(rooms[1], teachers[2], [s2, s3, s1]))
            and "ok",
            lambda c, y=y: update_class(c, y["id"], klass(rooms[0], teachers[3], [s3, s1]))
            and "ok",
            lambda c, x=x: delete_class(c, x["id"]) or "deleted",
        ]
        results = race(jobs)
        outcomes.update(results)
        assert errors(results) == [], results
    print(f"\nR-5 outcomes over 50 rounds: {dict(outcomes)}")


# ---- R-6: saves that share nothing run in parallel --------------------------


def test_r6_disjoint_saves_do_not_serialize(conn, ref):
    """Soft check of 'saves that share nothing never block each other'.
    Each save sleeps inside its transaction (via a slow detection query) so lock
    waits would show up as wall-clock time."""
    n = 8
    rooms = add_rows(conn, "rooms", "PR", n, capacity=True)
    teachers = add_rows(conn, "instructors", "PT", n)
    students = add_rows(conn, "students", "PS", n)

    from app.repositories import conflicts as repo

    real_detect = repo.detect
    pause = 0.25

    def slow_detect(c, **kw):
        c.execute("SELECT pg_sleep(%s)", (pause,))
        return real_detect(c, **kw)

    import app.services.conflicts as engine

    engine.conflicts_repo.detect = slow_detect
    try:
        reset_classes(conn)
        jobs = [
            (lambda c, i=i: create_class(c, klass(rooms[i], teachers[i], [students[i]])) and "ok")
            for i in range(n)
        ]
        t0 = time.perf_counter()
        results = race(jobs)
        elapsed = time.perf_counter() - t0
        assert results == ["ok"] * n

        # Same jobs, but all sharing one student: these must serialize.
        reset_classes(conn)
        shared = [
            (lambda c, i=i: create_class(c, klass(rooms[i], teachers[i], [students[0]])) and "ok")
            for i in range(n)
        ]
        t0 = time.perf_counter()
        shared_results = race(shared)
        shared_elapsed = time.perf_counter() - t0
    finally:
        engine.conflicts_repo.detect = real_detect

    assert Counter(shared_results) == {"ok": 1, "conflict": n - 1}
    print(
        f"\nR-6: {n} disjoint saves took {elapsed:.2f}s; {n} saves sharing a student took "
        f"{shared_elapsed:.2f}s (each save holds its locks >= {pause}s; "
        f"fully serial would be >= {n * pause:.2f}s)"
    )
    assert elapsed < n * pause * 0.5, "disjoint saves look serialized"
    assert shared_elapsed >= n * pause * 0.9, "shared saves should wait for each other"
