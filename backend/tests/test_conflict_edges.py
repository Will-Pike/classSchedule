"""Review §4.2: extra schedule-conflict edge cases on top of test_conflicts.py."""

from __future__ import annotations

import re

import psycopg
import pytest

from .conftest import DAY, at

NEXT_DAY = "2027-03-02"


def post(client, body: dict):
    return client.post("/api/classes", json=body)


def kinds(r) -> list[tuple[str, str]]:
    return [(c["type"], c["resource"]["name"]) for c in r.json()["conflicts"]]


# ---- Boundaries -------------------------------------------------------------


@pytest.mark.parametrize(("start", "end"), [("10:59", "12:00"), ("09:00", "10:01")])
def test_c1_one_minute_overlap_at_either_end_conflicts(client, create, payload, start, end):
    create(start="10:00", end="11:00", room="B204")
    r = post(client, payload(start=start, end=end, room="B204", instructor="Mr. Okafor"))
    assert r.status_code == 409
    assert kinds(r) == [("room", "B204")]


def test_c2_adjacent_before_is_not_a_conflict(client, create, payload):
    create(start="10:00", end="11:00", room="B204", students=["Ava Chen"])
    r = post(client, payload(start="09:00", end="10:00", room="B204", students=["Ava Chen"]))
    assert r.status_code == 201, r.json()


@pytest.mark.parametrize(
    "shared",
    [
        {"room": "B204"},
        {"instructor": "Ms. Lin"},
        {"students": ["Ava Chen"]},
    ],
    ids=["room", "instructor", "student"],
)
def test_c3_same_time_different_day_is_not_a_conflict(client, create, payload, shared):
    create(start="10:00", end="11:00", **shared)
    r = post(client, payload(start="10:00", end="11:00", day=NEXT_DAY, **shared))
    assert r.status_code == 201, r.json()


@pytest.mark.parametrize(
    ("start", "expected"),
    [("11:00:00", []), ("10:59:59", [("room", "B204")])],
    ids=["adjacent", "one-second-overlap"],
)
def test_c4_seconds_are_respected(client, payload, start, expected):
    base = payload(room="B204")
    first = {**base, "start_at": f"{DAY}T10:00:00", "end_at": f"{DAY}T11:00:00"}
    assert post(client, first).status_code == 201
    candidate = payload(room="B204", instructor="Mr. Okafor")
    candidate.update(start_at=f"{DAY}T{start}", end_at=f"{DAY}T12:00:00")
    r = client.post("/api/classes/validate", json=candidate)
    assert r.status_code == 200
    assert [(c["type"], c["resource"]["name"]) for c in r.json()["conflicts"]] == expected


# ---- Shape of the result ----------------------------------------------------


def test_c5_student_only_conflict(client, create, payload):
    create(start="10:00", end="11:00", room="A101", instructor="Dr. Patel", students=["Ava Chen"])
    r = post(
        client,
        payload(
            start="10:30",
            end="11:30",
            room="B204",
            instructor="Mr. Okafor",
            students=["Ava Chen", "Ben Carter"],
        ),
    )
    assert r.status_code == 409
    assert kinds(r) == [("student", "Ava Chen")]


def test_c6_several_students_one_entry_each_sorted_by_name(client, create, payload):
    existing = create(
        start="10:00", end="11:00", students=["Hana Sato", "Ben Carter", "Ella Johnson"]
    )
    r = post(
        client,
        payload(
            start="10:00",
            end="11:00",
            room="B204",
            instructor="Mr. Okafor",
            students=["Hana Sato", "Ella Johnson", "Ben Carter"],
        ),
    )
    assert r.status_code == 409
    assert kinds(r) == [("student", n) for n in ["Ben Carter", "Ella Johnson", "Hana Sato"]]
    assert {c["conflicting_class"]["id"] for c in r.json()["conflicts"]} == {existing["id"]}


def test_c7_three_overlapping_classes_in_one_room(client, create, payload):
    a = create(course="A", start="09:00", end="10:00", room="B204", instructor="Dr. Patel")
    b = create(course="B", start="10:00", end="11:00", room="B204", instructor="Mr. Okafor")
    c = create(course="C", start="11:00", end="12:00", room="B204", instructor="Ms. Lin")
    r = post(client, payload(start="09:30", end="11:30", room="B204", instructor="Ms. Lin"))
    assert r.status_code == 409
    rooms = [x for x in r.json()["conflicts"] if x["type"] == "room"]
    assert [x["conflicting_class"]["id"] for x in rooms] == [a["id"], b["id"], c["id"]]


# ---- Edits ------------------------------------------------------------------


def test_c8_edit_that_only_adds_students_hits_capacity(client, create, payload, ref):
    c = create(room="Lab 3", students=list(ref.students)[:8])
    r = client.put(
        f"/api/classes/{c['id']}", json=payload(room="Lab 3", students=list(ref.students)[:9])
    )
    assert r.status_code == 409
    assert kinds(r) == [("capacity", "Lab 3")]
    assert r.json()["conflicts"][0]["details"] == {"enrolled": 9, "capacity": 8}


def test_c9_edit_down_to_exactly_capacity_is_ok(client, create, payload, ref):
    c = create(room="A101", students=list(ref.students)[:10])
    r = client.put(
        f"/api/classes/{c['id']}", json=payload(room="Lab 3", students=list(ref.students)[:8])
    )
    assert r.status_code == 200, r.json()
    assert r.json()["enrolled_count"] == 8


def test_c10_moving_onto_an_adjacent_class_conflicts(client, create, payload):
    a = create(course="A", start="10:00", end="11:00", room="B204", instructor="Dr. Patel")
    b = create(course="B", start="11:00", end="12:00", room="B204", instructor="Mr. Okafor")
    r = client.put(
        f"/api/classes/{a['id']}", json=payload(course="A", start="11:00", end="12:00", room="B204")
    )
    assert r.status_code == 409
    assert [(c["type"], c["conflicting_class"]["id"]) for c in r.json()["conflicts"]] == [
        ("room", b["id"])
    ]


def test_c11_shifting_a_class_over_its_own_old_slot_is_ok(client, create, payload):
    a = create(start="10:00", end="11:00", room="B204", students=["Ava Chen"])
    r = client.put(
        f"/api/classes/{a['id']}",
        json=payload(start="10:30", end="11:30", room="B204", students=["Ava Chen"]),
    )
    assert r.status_code == 200, r.json()


def test_c12_exclude_id_of_an_unrelated_class_still_reports_the_overlap(client, create, payload):
    overlap = create(course="Overlap", start="10:00", end="11:00", room="B204")
    other = create(course="Other", start="14:00", end="15:00", room="A101")
    r = client.post(
        f"/api/classes/validate?exclude_id={other['id']}",
        json=payload(start="10:30", end="11:30", room="B204", instructor="Ms. Lin"),
    )
    assert r.status_code == 200
    assert [c["conflicting_class"]["id"] for c in r.json()["conflicts"]] == [overlap["id"]]


def test_c13_deleting_frees_the_slot(client, create, payload, conn):
    a = create(start="10:00", end="11:00", room="B204", students=["Ava Chen", "Ben Carter"])
    assert client.delete(f"/api/classes/{a['id']}").status_code == 204
    n = conn.execute("SELECT count(*) AS n FROM enrollments").fetchone()["n"]
    assert n == 0
    r = post(
        client,
        payload(start="10:00", end="11:00", room="B204", students=["Ava Chen", "Ben Carter"]),
    )
    assert r.status_code == 201


def test_c14_student_in_the_edited_class_and_another_is_reported_once(client, create, payload):
    a = create(
        course="A",
        start="10:00",
        end="11:00",
        room="A101",
        instructor="Dr. Patel",
        students=["Ava Chen"],
    )
    b = create(
        course="B",
        start="12:00",
        end="13:00",
        room="B204",
        instructor="Mr. Okafor",
        students=["Ava Chen"],
    )
    # Move A (which already holds Ava) onto B's time.
    r = client.put(
        f"/api/classes/{a['id']}",
        json=payload(course="A", start="12:30", end="13:30", room="A101", students=["Ava Chen"]),
    )
    assert r.status_code == 409
    assert [
        (c["type"], c["resource"]["name"], c["conflicting_class"]["id"])
        for c in r.json()["conflicts"]
    ] == [("student", "Ava Chen", b["id"])]


@pytest.mark.parametrize(
    ("candidate", "expected_n"),
    [
        ({"room": "B204", "instructor": "Dr. Patel"}, 1),  # room
        ({"room": "B204", "instructor": "Ms. Lin"}, 2),  # room + instructor
        ({"room": "B204", "instructor": "Ms. Lin", "students": ["Ava Chen"]}, 3),
        # room + instructor + student + capacity (Lab 3 holds 8, 9 enrolled)
        ({"room": "Lab 3", "instructor": "Ms. Lin", "nine": True}, 5),
    ],
    ids=["1", "2", "3", "all-four-types"],
)
def test_c15_message_count_matches_conflicts(client, create, payload, ref, candidate, expected_n):
    create(
        start="10:00",
        end="11:00",
        room="B204",
        instructor="Ms. Lin",
        students=["Ava Chen", "Ben Carter"],
    )
    create(start="10:00", end="11:00", room="Lab 3", instructor="Mr. Okafor")
    if candidate.pop("nine", False):
        candidate["students"] = list(ref.students)[:9]
    r = post(client, payload(start="10:00", end="11:00", **candidate))
    assert r.status_code == 409
    conflicts = r.json()["conflicts"]
    n = int(re.search(r"has (\d+) scheduling conflicts?\.", r.json()["message"]).group(1))
    assert n == len(conflicts) == expected_n


# ---- The database safety net ------------------------------------------------

RAW_INSERT = """INSERT INTO classes (course_name, room_id, instructor_id, start_at, end_at)
                VALUES (%s, %s, %s, %s, %s)"""


def test_c16_exclusion_constraint_covers_the_instructor_and_allows_adjacent(create, conn, ref):
    create(start="10:00", end="11:00", room="A101", instructor="Ms. Lin")
    with pytest.raises(psycopg.errors.ExclusionViolation):
        conn.execute(
            RAW_INSERT,
            ("Sneaky", ref.rooms["B204"], ref.instructors["Ms. Lin"], at("10:30"), at("11:30")),
        )
    conn.execute(
        RAW_INSERT,
        ("Adjacent", ref.rooms["B204"], ref.instructors["Ms. Lin"], at("11:00"), at("12:00")),
    )


@pytest.mark.parametrize(
    ("start", "end"),
    [(at("11:00"), at("10:00")), (at("10:00"), at("10:00")), (at("23:00"), f"{NEXT_DAY}T01:00")],
    ids=["end-before-start", "zero-length", "across-midnight"],
)
def test_c17_check_constraints_refuse_bad_times(conn, ref, start, end):
    with pytest.raises(psycopg.errors.CheckViolation):
        conn.execute(
            RAW_INSERT, ("Bad", ref.rooms["A101"], ref.instructors["Dr. Patel"], start, end)
        )


def test_c18_safety_net_409_has_empty_conflicts_and_a_message(client, create, payload, monkeypatch):
    """H-4 backend side: when the engine misses a clash and the EXCLUDE constraint
    catches it, the 409 carries `conflicts: []`. The UI must still show something."""
    from app.services import classes as service

    create(start="10:00", end="11:00", room="B204")
    monkeypatch.setattr(service, "find_conflicts", lambda *a, **k: [])
    r = post(client, payload(start="10:30", end="11:30", room="B204", instructor="Mr. Okafor"))
    assert r.status_code == 409
    assert r.json() == {
        "error": "schedule_conflict",
        "message": "This class overlaps another booking for the same room or instructor.",
        "conflicts": [],
    }
