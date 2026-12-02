"""Conflict engine: overlap boundaries, each conflict type, and edits.

The first three tests are the three overlap examples from the brief.
"""

from __future__ import annotations

import pytest


def post(client, body):
    return client.post("/api/classes", json=body)


def types(response) -> list[str]:
    return [c["type"] for c in response.json()["conflicts"]]


# ---- The brief's three examples ------------------------------------------


def test_brief_example_1_partial_overlap_conflicts(client, create, payload):
    create(start="10:00", end="11:30", room="B204")
    r = post(client, payload(start="11:00", end="12:30", room="B204", instructor="Mr. Okafor"))
    assert r.status_code == 409
    assert types(r) == ["room"]


def test_brief_example_2_adjacent_classes_do_not_conflict(client, create, payload):
    create(start="10:00", end="11:00", room="B204")
    after = post(client, payload(start="11:00", end="12:00", room="B204"))
    before = post(client, payload(start="09:00", end="10:00", room="B204"))
    assert after.status_code == 201, after.json()
    assert before.status_code == 201, before.json()


def test_brief_example_3_identical_times_conflict(client, create, payload):
    create(start="10:00", end="11:30", room="B204")
    r = post(client, payload(start="10:00", end="11:30", room="B204", instructor="Mr. Okafor"))
    assert r.status_code == 409
    assert types(r) == ["room"]


@pytest.mark.parametrize(
    ("start", "end"),
    [("10:15", "10:45"), ("09:00", "13:00")],
    ids=["new-inside-existing", "new-contains-existing"],
)
def test_containment_conflicts_both_ways(client, create, payload, start, end):
    create(start="10:00", end="11:30", room="B204")
    r = post(client, payload(start=start, end=end, room="B204", instructor="Mr. Okafor"))
    assert r.status_code == 409
    assert types(r) == ["room"]


def test_other_days_never_conflict(client, create, payload):
    create(start="10:00", end="11:30", room="B204")
    r = post(client, payload(start="10:00", end="11:30", room="B204", day="2027-03-02"))
    assert r.status_code == 201


# ---- Each conflict type ---------------------------------------------------


def test_instructor_conflict_in_a_different_room(client, create, payload):
    existing = create(start="10:00", end="11:00", room="A101", instructor="Ms. Lin")
    r = post(client, payload(start="10:30", end="11:30", room="B204", instructor="Ms. Lin"))
    assert r.status_code == 409
    [c] = r.json()["conflicts"]
    assert c["type"] == "instructor"
    assert c["resource"]["name"] == "Ms. Lin"
    assert c["conflicting_class"]["id"] == existing["id"]


def test_student_conflict_names_the_student_and_the_class(client, create, payload):
    chem = create(course="Chemistry", start="09:00", end="10:30", students=["Ava Chen"])
    r = post(
        client,
        payload(start="10:00", end="11:00", room="B204", instructor="Mr. Okafor",
                students=["Ava Chen", "Chloe Nguyen"]),
    )  # fmt: skip
    assert r.status_code == 409
    [c] = r.json()["conflicts"]
    assert c["type"] == "student"
    assert c["resource"]["name"] == "Ava Chen"
    assert c["conflicting_class"] == {
        "id": chem["id"],
        "course": "Chemistry",
        "start_at": "2027-03-01T09:00:00",
        "end_at": "2027-03-01T10:30:00",
    }
    assert c["message"] == "Ava Chen is already enrolled in Chemistry, 09:00–10:30."


def test_one_student_in_two_overlapping_classes_gives_two_entries(client, create, payload):
    create(course="Chemistry", start="09:00", end="10:00", room="A101", students=["Ava Chen"])
    create(course="Biology", start="10:00", end="11:00", room="B204", instructor="Ms. Lin",
           students=["Ava Chen"])  # fmt: skip
    r = post(client, payload(start="09:30", end="10:30", room="Lab 3", instructor="Mr. Okafor",
                             students=["Ava Chen"]))  # fmt: skip
    assert r.status_code == 409
    conflicts = r.json()["conflicts"]
    assert [(c["type"], c["conflicting_class"]["course"]) for c in conflicts] == [
        ("student", "Chemistry"),
        ("student", "Biology"),
    ]


def test_capacity_equal_passes_and_one_over_fails(client, payload, ref):
    eight = list(ref.students)[:8]
    nine = list(ref.students)[:9]
    ok = post(client, payload(room="Lab 3", students=eight))
    assert ok.status_code == 201, ok.json()

    over = post(client, payload(room="Lab 3", start="13:00", end="14:00", students=nine))
    assert over.status_code == 409
    [c] = over.json()["conflicts"]
    assert c["type"] == "capacity"
    assert c["details"] == {"enrolled": 9, "capacity": 8}
    assert "conflicting_class" not in c


def test_zero_students_is_valid(client, payload):
    r = post(client, payload(students=[]))
    assert r.status_code == 201
    assert r.json()["enrolled_count"] == 0


# ---- Several at once ------------------------------------------------------


def test_multiple_conflicts_are_returned_together(client, create, payload):
    """Demo scenario 3: instructor + two students, all in one 409."""
    create(course="Chemistry", start="09:00", end="10:30", room="Lab 3", instructor="Ms. Lin",
           students=["Ava Chen", "Ben Carter"])  # fmt: skip
    r = post(client, payload(start="10:00", end="11:00", room="A101", instructor="Ms. Lin",
                             students=["Ava Chen", "Ben Carter"]))  # fmt: skip
    assert r.status_code == 409
    body = r.json()
    assert types(r) == ["instructor", "student", "student"]
    assert [c["resource"]["name"] for c in body["conflicts"]] == ["Ms. Lin", "Ava Chen",
                                                                 "Ben Carter"]  # fmt: skip
    assert body["message"] == "This class has 3 scheduling conflicts."


def test_one_class_can_hit_all_four_conflict_types(client, create, payload, ref):
    nine = list(ref.students)[:9]
    create(start="10:00", end="11:00", room="Lab 3", instructor="Dr. Patel", students=["Ava Chen"])
    r = post(client, payload(start="10:30", end="11:30", room="Lab 3", instructor="Dr. Patel",
                             students=nine))  # fmt: skip
    assert r.status_code == 409
    assert types(r) == ["room", "instructor", "student", "capacity"]


# ---- Edits ----------------------------------------------------------------


def test_edit_never_conflicts_with_itself(client, create, payload):
    """Demo scenario 5: change only the chapter."""
    c = create(start="13:00", end="14:00", students=["Ava Chen"])
    body = payload(start="13:00", end="14:00", students=["Ava Chen"], chapter="Ch. 3: Organs")
    r = client.put(f"/api/classes/{c['id']}", json=body)
    assert r.status_code == 200, r.json()
    assert r.json()["chapter"] == "Ch. 3: Organs"


def test_edit_that_moves_into_a_conflict_fails(client, create, payload):
    create(course="Chemistry", start="09:00", end="10:00", room="B204")
    c = create(start="13:00", end="14:00", room="B204", instructor="Mr. Okafor")
    r = client.put(
        f"/api/classes/{c['id']}",
        json=payload(start="09:30", end="10:30", room="B204", instructor="Mr. Okafor"),
    )
    assert r.status_code == 409
    assert types(r) == ["room"]
    # The class keeps its old time.
    assert client.get(f"/api/classes/{c['id']}").json()["start_at"] == "2027-03-01T13:00:00"


def test_edit_changing_only_the_room_rechecks_capacity(client, create, payload, ref):
    """Demo scenario 6: move a 10-student class into a room for 8."""
    ten = list(ref.students)[:10]
    c = create(room="A101", students=ten)
    r = client.put(f"/api/classes/{c['id']}", json=payload(room="Lab 3", students=ten))
    assert r.status_code == 409
    assert types(r) == ["capacity"]


def test_edit_changing_only_students_rechecks_student_conflicts(client, create, payload):
    create(course="Chemistry", start="10:00", end="11:00", room="B204", instructor="Ms. Lin",
           students=["Ben Carter"])  # fmt: skip
    c = create(start="10:00", end="11:00", room="A101", students=["Ava Chen"])
    r = client.put(f"/api/classes/{c['id']}", json=payload(students=["Ava Chen", "Ben Carter"]))
    assert r.status_code == 409
    assert types(r) == ["student"]


# ---- Dry run --------------------------------------------------------------


def test_validate_reports_conflicts_without_writing(client, create, payload, conn):
    create(start="10:00", end="11:00", room="B204")
    r = client.post("/api/classes/validate", json=payload(start="10:30", end="11:30", room="B204"))
    assert r.status_code == 200
    assert [c["type"] for c in r.json()["conflicts"]] == ["room", "instructor"]
    assert conn.execute("SELECT count(*) AS n FROM classes").fetchone()["n"] == 1


def test_validate_with_exclude_id_ignores_the_class_being_edited(client, create, payload):
    c = create(start="10:00", end="11:00", room="B204")
    body = payload(start="10:00", end="11:00", room="B204")
    assert client.post("/api/classes/validate", json=body).json()["conflicts"]
    r = client.post(f"/api/classes/validate?exclude_id={c['id']}", json=body)
    assert r.json() == {"conflicts": []}
