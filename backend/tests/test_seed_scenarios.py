"""The six demo scenarios from the README, run against the real seed data.

If these pass, the demo script works exactly as written.
"""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from app.schemas import ClassIn
from app.services.conflicts import find_conflicts
from db.seed import seed

TODAY = date(2027, 3, 3)  # a Wednesday; the seed builds that week (Mon 2027-03-01)
MON, TUE, WED = (date(2027, 3, 1) + timedelta(days=i) for i in range(3))


@pytest.fixture
def seeded(conn):
    seed(conn, today=TODAY)
    q = lambda sql: {r["name"]: r["id"] for r in conn.execute(sql).fetchall()}  # noqa: E731
    ids = {
        **q("SELECT name, id FROM rooms"),
        **q("SELECT name, id FROM instructors"),
        **q("SELECT name, id FROM students"),
    }
    classes = q("SELECT course_name AS name, id FROM classes")
    yield ids, classes
    # Leave a clean schema for the other tests' fixtures.
    conn.execute(
        "TRUNCATE enrollments, classes, students, instructors, rooms RESTART IDENTITY CASCADE"
    )


def body(ids, day, start, end, room, instructor, students=(), course="Demo"):
    return {
        "course_name": course,
        "chapter": "",
        "room_id": ids[room],
        "instructor_id": ids[instructor],
        "start_at": f"{day}T{start}:00",
        "end_at": f"{day}T{end}:00",
        "student_ids": [ids[s] for s in students],
    }


def types(r):
    return [c["type"] for c in r.json()["conflicts"]]


def test_seed_itself_has_no_conflicts(conn, seeded):
    rows = conn.execute(
        """SELECT c.*, COALESCE(array_agg(e.student_id) FILTER (WHERE e.student_id IS NOT NULL),
                                '{}') AS student_ids
           FROM classes c LEFT JOIN enrollments e ON e.class_id = c.id GROUP BY c.id"""
    ).fetchall()
    assert len(rows) == 10
    for row in rows:
        candidate = ClassIn(**{k: row[k] for k in ClassIn.model_fields})
        assert find_conflicts(conn, candidate, exclude_class_id=row["id"]) == [], row


def test_scenario_1_room_conflict(client, seeded):
    ids, _ = seeded
    r = client.post("/api/classes", json=body(ids, MON, "11:00", "12:30", "B204", "Mr. Okafor"))
    assert r.status_code == 409
    assert types(r) == ["room"]


def test_scenario_2_adjacent_is_allowed(client, seeded):
    ids, _ = seeded
    r = client.post("/api/classes", json=body(ids, MON, "11:30", "12:30", "B204", "Mr. Okafor"))
    assert r.status_code == 201, r.json()


def test_scenario_3_instructor_and_two_students(client, seeded):
    ids, _ = seeded
    r = client.post(
        "/api/classes",
        json=body(ids, TUE, "10:00", "11:00", "A101", "Ms. Lin", ["Ava Chen", "Ben Carter"]),
    )
    assert r.status_code == 409
    assert types(r) == ["instructor", "student", "student"]


def test_scenario_4_capacity(client, seeded):
    ids, _ = seeded
    ten = ["Ava Chen", "Ben Carter", "Chloe Nguyen", "Diego Ramos", "Ella Johnson",
           "Farah Khan", "Gabe Wilson", "Hana Sato", "Isaac Brown", "Jade Kim"]  # fmt: skip
    r = client.post(
        "/api/classes", json=body(ids, TUE, "15:00", "16:00", "Lab 3", "Prof. García", ten)
    )
    assert r.status_code == 409
    assert types(r) == ["capacity"]
    assert r.json()["conflicts"][0]["details"] == {"enrolled": 10, "capacity": 8}


def test_scenario_5_edit_chapter_only(client, seeded):
    _, classes = seeded
    bio = client.get(f"/api/classes/{classes['Biology']}").json()
    edit = {
        "course_name": bio["course_name"],
        "chapter": "Ch. 3: Tissues",
        "room_id": bio["room"]["id"],
        "instructor_id": bio["instructor"]["id"],
        "start_at": bio["start_at"],
        "end_at": bio["end_at"],
        "student_ids": bio["student_ids"],
    }
    r = client.put(f"/api/classes/{bio['id']}", json=edit)
    assert r.status_code == 200, r.json()
    assert r.json()["chapter"] == "Ch. 3: Tissues"


def test_scenario_6_capacity_on_edit(client, seeded):
    ids, classes = seeded
    physics = client.get(f"/api/classes/{classes['Physics']}").json()
    assert physics["enrolled_count"] == 13
    edit = {
        "course_name": physics["course_name"],
        "chapter": physics["chapter"],
        "room_id": ids["B204"],
        "instructor_id": physics["instructor"]["id"],
        "start_at": physics["start_at"],
        "end_at": physics["end_at"],
        "student_ids": physics["student_ids"],
    }
    r = client.put(f"/api/classes/{physics['id']}", json=edit)
    assert r.status_code == 409
    assert types(r) == ["capacity"]
    assert r.json()["conflicts"][0]["details"] == {"enrolled": 13, "capacity": 12}


def test_seed_on_a_weekend_adds_a_class_today(conn):
    saturday = date(2027, 3, 6)
    seed(conn, today=saturday)
    n = conn.execute(
        "SELECT count(*) AS n FROM classes WHERE start_at::date = %s", (saturday,)
    ).fetchone()["n"]
    assert n == 1
    conn.execute(
        "TRUNCATE enrollments, classes, students, instructors, rooms RESTART IDENTITY CASCADE"
    )
