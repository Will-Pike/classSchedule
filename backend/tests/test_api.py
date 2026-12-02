"""API contract: status codes, the error envelope, reads, and atomicity."""

from __future__ import annotations

import psycopg
import pytest
from fastapi.testclient import TestClient

from app.main import app

from .conftest import at


def count(conn, table: str) -> int:
    return conn.execute(f"SELECT count(*) AS n FROM {table}").fetchone()["n"]


# ---- 400 ------------------------------------------------------------------


@pytest.mark.parametrize(("start", "end"), [("11:00", "10:00"), ("10:00", "10:00")])
def test_400_when_end_is_not_after_start(client, payload, start, end):
    r = client.post("/api/classes", json=payload(start=start, end=end))
    assert r.status_code == 400
    body = r.json()
    assert body["error"] == "validation_error"
    assert body["fields"] == {"end_at": "End time must be after start time."}


def test_400_when_class_spans_two_days(client, payload):
    body = payload(start="22:00", end="23:00")
    body["end_at"] = at("01:00", "2027-03-02")
    r = client.post("/api/classes", json=body)
    assert r.status_code == 400
    assert "end_at" in r.json()["fields"]


def test_400_for_unknown_room_instructor_and_students(client, payload):
    body = payload(students=["Ava Chen"])
    body.update(room_id=999, instructor_id=998, student_ids=[body["student_ids"][0], 997])
    r = client.post("/api/classes", json=body)
    assert r.status_code == 400
    assert set(r.json()["fields"]) == {"room_id", "instructor_id", "student_ids"}
    assert "997" in r.json()["fields"]["student_ids"]


def test_400_for_duplicate_students(client, payload):
    body = payload(students=["Ava Chen", "Ava Chen"])
    r = client.post("/api/classes", json=body)
    assert r.status_code == 400
    assert "student_ids" in r.json()["fields"]


def test_400_for_missing_and_malformed_fields(client):
    r = client.post("/api/classes", json={"course_name": "", "start_at": "not a date"})
    assert r.status_code == 400
    fields = r.json()["fields"]
    assert {"course_name", "start_at", "end_at", "room_id", "instructor_id"} <= set(fields)


def test_400_for_bad_list_range(client, ref):
    assert client.get("/api/classes?from=2027-03-07&to=2027-03-01").status_code == 400
    assert client.get("/api/classes?from=nope&to=2027-03-01").status_code == 400
    assert client.get("/api/classes").status_code == 400


# ---- 409 ------------------------------------------------------------------


def test_409_body_matches_the_documented_shape(client, create, payload):
    existing = create(course="Algebra I", start="10:00", end="11:30", room="B204")
    r = client.post(
        "/api/classes",
        json=payload(start="11:00", end="12:30", room="B204", instructor="Mr. Okafor"),
    )
    assert r.status_code == 409
    assert r.json() == {
        "error": "schedule_conflict",
        "message": "This class has 1 scheduling conflict.",
        "conflicts": [
            {
                "type": "room",
                "resource": {"id": existing["room"]["id"], "name": "B204"},
                "conflicting_class": {
                    "id": existing["id"],
                    "course": "Algebra I",
                    "start_at": "2027-03-01T10:00:00",
                    "end_at": "2027-03-01T11:30:00",
                },
                "message": "B204 is already booked for Algebra I, 10:00–11:30.",
            }
        ],
    }


def test_nothing_is_written_after_a_409(client, create, payload, conn):
    create(start="10:00", end="11:00", room="B204", students=["Ava Chen"])
    classes, enrollments = count(conn, "classes"), count(conn, "enrollments")
    r = client.post("/api/classes", json=payload(start="10:30", end="11:30", room="B204",
                                                 students=["Ben Carter"]))  # fmt: skip
    assert r.status_code == 409
    assert (count(conn, "classes"), count(conn, "enrollments")) == (classes, enrollments)


def test_failed_edit_leaves_enrollments_untouched(client, create, payload, ref):
    c = create(room="A101", students=["Ava Chen"])
    nine = list(ref.students)[:9]
    r = client.put(f"/api/classes/{c['id']}", json=payload(room="Lab 3", students=nine))
    assert r.status_code == 409
    assert client.get(f"/api/classes/{c['id']}").json()["student_ids"] == [ref.students["Ava Chen"]]


def test_database_exclusion_constraint_is_a_safety_net(create, conn, ref):
    """Even a raw INSERT that skips the service can't double-book a room."""
    create(start="10:00", end="11:00", room="B204")
    with pytest.raises(psycopg.errors.ExclusionViolation):
        conn.execute(
            """INSERT INTO classes (course_name, room_id, instructor_id, start_at, end_at)
               VALUES ('Sneaky', %s, %s, %s, %s)""",
            (ref.rooms["B204"], ref.instructors["Mr. Okafor"], at("10:30"), at("11:30")),
        )


# ---- 404 / 500 ------------------------------------------------------------


def test_404_for_unknown_class(client, payload):
    assert client.get("/api/classes/9999").status_code == 404
    r = client.put("/api/classes/9999", json=payload())
    assert r.status_code == 404
    assert r.json()["error"] == "not_found"
    assert client.delete("/api/classes/9999").status_code == 404


def test_500_is_generic_and_does_not_leak_details(client, monkeypatch, ref):
    from app.services import classes as service

    def boom(*_args, **_kwargs):
        raise RuntimeError("secret connection string postgres://user:pw@host")

    monkeypatch.setattr(service, "list_classes", boom)
    # No `with`: reuse the session client's pool instead of running the lifespan again.
    r = TestClient(app, raise_server_exceptions=False).get(
        "/api/classes?from=2027-03-01&to=2027-03-07"
    )
    assert r.status_code == 500
    assert r.json() == {
        "error": "internal_error",
        "message": "Something went wrong. Please try again.",
    }
    assert "secret" not in r.text


# ---- Reads and other writes ----------------------------------------------


def test_list_returns_range_sorted_with_enrolled_count(client, create, ref):
    create(course="Late", start="15:00", end="16:00", students=["Ava Chen", "Ben Carter"])
    create(course="Early", start="08:00", end="09:00", room="B204")
    create(course="Next week", start="08:00", end="09:00", day="2027-03-08")

    r = client.get("/api/classes?from=2027-03-01&to=2027-03-07")
    assert r.status_code == 200
    rows = r.json()
    assert [c["course_name"] for c in rows] == ["Early", "Late"]
    late = rows[1]
    assert late["enrolled_count"] == 2
    assert late["room"] == {"id": ref.rooms["A101"], "name": "A101", "capacity": 30}
    assert late["instructor"] == {"id": ref.instructors["Dr. Patel"], "name": "Dr. Patel"}


def test_get_one_includes_student_ids(client, create, ref):
    c = create(students=["Ben Carter", "Ava Chen"])
    body = client.get(f"/api/classes/{c['id']}").json()
    expected = [ref.students["Ava Chen"], ref.students["Ben Carter"]]
    assert sorted(body["student_ids"]) == sorted(expected)


def test_reference_lists(client, ref):
    assert [r["name"] for r in client.get("/api/rooms").json()] == ["A101", "B204", "Lab 3"]
    assert len(client.get("/api/instructors").json()) == 3
    assert len(client.get("/api/students").json()) == 12


def test_delete_removes_class_and_enrollments(client, create, conn):
    c = create(students=["Ava Chen"])
    assert client.delete(f"/api/classes/{c['id']}").status_code == 204
    assert count(conn, "classes") == 0
    assert count(conn, "enrollments") == 0
