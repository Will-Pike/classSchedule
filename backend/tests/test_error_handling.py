"""Review §4.1: error handling at the edges of the input space.

Tests that assert the *correct* behaviour of a known bug are marked
`xfail(strict=True)` with the hypothesis id from REVIEW_AND_TEST_PLAN.md, so the
suite stays green and each one flips to a failure (XPASS) once the bug is fixed.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app

from .conftest import at

INT_MAX = 2**31 - 1
TOO_BIG = 2**31  # one past Postgres INT


@pytest.fixture
def safe_client(client: TestClient) -> TestClient:
    """A client that returns 500 responses instead of re-raising server errors.
    Depends on `client` so the app's lifespan (and its pool) is already running."""
    return TestClient(app, raise_server_exceptions=False)


def count(conn, table: str) -> int:
    return conn.execute(f"SELECT count(*) AS n FROM {table}").fetchone()["n"]


# ---- H-1: ids larger than Postgres INT --------------------------------------


def test_e1_room_id_above_int_range_is_a_400(safe_client, payload):
    r = safe_client.post("/api/classes", json=payload(room_id=TOO_BIG))
    assert r.status_code == 400, r.text
    assert "room_id" in r.json()["fields"]


def test_e1b_instructor_id_above_int_range_is_a_400(safe_client, payload):
    r = safe_client.post("/api/classes", json=payload(instructor_id=TOO_BIG))
    assert r.status_code == 400, r.text
    assert "instructor_id" in r.json()["fields"]


@pytest.mark.xfail(
    strict=True,
    reason="H-1: student id > INT max hits `%s::int[]` -> NumericValueOutOfRange -> 500",
)
def test_e2_student_id_above_int_range_is_a_400(safe_client, payload):
    r = safe_client.post("/api/classes", json=payload(student_ids=[TOO_BIG]))
    assert r.status_code == 400, r.text
    assert "student_ids" in r.json()["fields"]


@pytest.mark.xfail(strict=True, reason="H-1: same cast in /validate -> 500")
def test_e2b_student_id_above_int_range_on_validate_is_a_400(safe_client, payload):
    r = safe_client.post("/api/classes/validate", json=payload(student_ids=[TOO_BIG]))
    assert r.status_code == 400, r.text


def test_e2c_student_id_at_int_max_is_a_plain_unknown_id(safe_client, payload):
    r = safe_client.post("/api/classes", json=payload(student_ids=[INT_MAX]))
    assert r.status_code == 400
    assert str(INT_MAX) in r.json()["fields"]["student_ids"]


@pytest.mark.parametrize("method", ["GET", "PUT", "DELETE"])
def test_e3_class_id_above_int_range_is_a_404(safe_client, payload, method):
    kwargs = {"json": payload()} if method == "PUT" else {}
    r = safe_client.request(method, f"/api/classes/{TOO_BIG}", **kwargs)
    assert r.status_code in (400, 404), r.text


def test_e4_exclude_id_above_int_range_is_a_404(safe_client, payload):
    r = safe_client.post(f"/api/classes/validate?exclude_id={TOO_BIG}", json=payload())
    assert r.status_code in (400, 404), r.text


# ---- H-2: NUL bytes ---------------------------------------------------------


@pytest.mark.xfail(strict=True, reason="H-2: NUL in text -> psycopg DataError -> 500")
@pytest.mark.parametrize("field", ["course_name", "chapter"])
def test_e5_nul_byte_in_text_is_a_400(safe_client, payload, conn, field):
    r = safe_client.post("/api/classes", json=payload(**{field: "A\u0000B"}))
    assert r.status_code == 400, r.text
    assert field in r.json()["fields"]


def test_e5b_nul_byte_does_not_write_anything(safe_client, payload, conn):
    safe_client.post("/api/classes", json=payload(course_name="A\u0000B"))
    assert count(conn, "classes") == 0


# ---- H-3: date overflow -----------------------------------------------------


@pytest.mark.xfail(strict=True, reason="H-3: end + timedelta(days=1) -> OverflowError -> 500")
def test_e6_list_on_the_last_representable_date_is_not_a_500(safe_client, ref):
    r = safe_client.get("/api/classes?from=9999-12-31&to=9999-12-31")
    assert r.status_code in (200, 400), r.text


def test_e6b_list_on_the_first_representable_date_is_fine(safe_client, ref):
    r = safe_client.get("/api/classes?from=0001-01-01&to=0001-01-01")
    assert r.status_code == 200
    assert r.json() == []


# ---- Range cap --------------------------------------------------------------


def test_e7_range_cap_boundary(client, ref):
    """Pins the current rule: (to - from).days <= 62, i.e. 63 calendar days
    inclusive are accepted and 64 are refused. See FINDINGS (docs wording)."""
    ok = client.get("/api/classes?from=2027-03-01&to=2027-05-02")  # 62 days apart
    too_long = client.get("/api/classes?from=2027-03-01&to=2027-05-03")  # 63 days apart
    assert ok.status_code == 200
    assert too_long.status_code == 400
    assert too_long.json()["fields"] == {"to": "The range can be at most 62 days."}


# ---- Datetime parsing -------------------------------------------------------


@pytest.mark.parametrize(
    ("start", "end"),
    [
        (at("10:00") + "Z", at("11:00") + "Z"),
        (at("10:00") + "+02:00", at("11:00") + "+02:00"),
        (at("10:00") + "+00:00", at("11:00")),
        (1803967200, 1803970800),  # Unix timestamps -> tz-aware
    ],
    ids=["Z", "+02:00", "offset-on-start-only", "unix-number"],
)
def test_e8_datetimes_with_an_offset_are_a_400(client, payload, start, end):
    r = client.post("/api/classes", json=payload(start_at=start, end_at=end))
    assert r.status_code == 400, r.text
    assert r.json()["fields"] == {"start_at": "Use local time without a UTC offset."}


def test_e8b_offset_on_end_only_is_reported_on_start_at(client, payload):
    """Recorded behaviour: the message is attached to start_at even when only
    end_at carries the offset (minor: the UI shows it on the Start field)."""
    r = client.post("/api/classes", json=payload(end_at=at("11:00") + "Z"))
    assert r.status_code == 400
    assert list(r.json()["fields"]) == ["start_at"]


def test_e9_date_only_is_read_as_midnight(client, payload):
    """Recorded behaviour: Pydantic accepts 'YYYY-MM-DD' as midnight. With both
    ends date-only the class is zero-length, so it is refused by the end > start rule."""
    r = client.post("/api/classes", json=payload(start_at="2027-03-01", end_at="2027-03-01"))
    assert r.status_code == 400
    assert r.json()["fields"] == {"end_at": "End time must be after start time."}
    r = client.post("/api/classes", json=payload(start_at="2027-03-01", end_at=at("01:00")))
    assert r.status_code == 201
    assert r.json()["start_at"] == "2027-03-01T00:00:00"


def test_e9b_seconds_and_microseconds_are_kept(client, payload):
    r = client.post(
        "/api/classes",
        json=payload(start_at="2027-03-01T10:00:30", end_at="2027-03-01T11:00:00.250000"),
    )
    assert r.status_code == 201
    assert r.json()["start_at"] == "2027-03-01T10:00:30"
    assert r.json()["end_at"] == "2027-03-01T11:00:00.250000"


# ---- Malformed bodies, methods, paths ---------------------------------------


@pytest.mark.parametrize(
    ("content", "headers"),
    [
        ("[]", {"content-type": "application/json"}),
        ('"x"', {"content-type": "application/json"}),
        ("", {"content-type": "application/json"}),
        ("{", {"content-type": "application/json"}),
        ('{"course_name": "x"}', {"content-type": "text/plain"}),
    ],
    ids=["array", "string", "empty", "invalid-json", "text-plain"],
)
def test_e10_body_that_is_not_a_json_object_is_a_400(safe_client, ref, content, headers):
    r = safe_client.post("/api/classes", content=content, headers=headers)
    assert r.status_code == 400, r.text
    body = r.json()
    assert body["error"] == "validation_error"
    assert body["fields"]


def test_e11_wrong_method_is_405_and_unknown_path_is_404(safe_client):
    r = safe_client.patch("/api/classes/1", json={})
    assert r.status_code == 405
    assert r.json() == {"error": "http_error", "message": "Method Not Allowed"}
    r = safe_client.get("/api/nope")
    assert r.status_code == 404
    assert r.json() == {"error": "not_found", "message": "Not Found"}


# ---- Field rules ------------------------------------------------------------


@pytest.mark.parametrize(
    ("override", "field"),
    [
        ({"course_name": "x" * 201}, "course_name"),
        ({"chapter": "x" * 201}, "chapter"),
        ({"course_name": "    "}, "course_name"),
    ],
    ids=["course-201", "chapter-201", "course-spaces"],
)
def test_e12_text_limits(client, payload, override, field):
    r = client.post("/api/classes", json=payload(**override))
    assert r.status_code == 400
    assert list(r.json()["fields"]) == [field]


def test_e12b_200_characters_is_accepted(client, payload):
    r = client.post("/api/classes", json=payload(course_name="x" * 200, chapter="y" * 200))
    assert r.status_code == 201


@pytest.mark.parametrize("ids", [[0], [-1], [0, -5]])
def test_e13_zero_or_negative_student_ids_are_unknown(client, payload, ids):
    r = client.post("/api/classes", json=payload(student_ids=ids))
    assert r.status_code == 400
    msg = r.json()["fields"]["student_ids"]
    assert msg.startswith("Unknown student id(s):")
    for i in ids:
        assert str(i) in msg


def test_e14_put_on_a_deleted_class_is_404_and_writes_nothing(client, create, payload, conn):
    keep = create(start="08:00", end="09:00", students=["Ava Chen"])
    gone = create(start="10:00", end="11:00", room="B204")
    assert client.delete(f"/api/classes/{gone['id']}").status_code == 204
    before = (count(conn, "classes"), count(conn, "enrollments"))

    r = client.put(f"/api/classes/{gone['id']}", json=payload(students=["Ben Carter"]))
    assert r.status_code == 404
    assert r.json() == {"error": "not_found", "message": f"Class {gone['id']} was not found."}
    assert (count(conn, "classes"), count(conn, "enrollments")) == before
    assert client.get(f"/api/classes/{keep['id']}").status_code == 200


def test_e15_validate_uses_the_same_reference_rules_as_save(client, payload):
    r = client.post("/api/classes/validate", json=payload(room_id=999))
    assert r.status_code == 400
    assert r.json()["fields"] == {"room_id": "Room 999 does not exist."}


# ---- E-16: every error uses the envelope and leaks nothing ------------------

LEAKS = ("Traceback", "psycopg", "SELECT", "INSERT", "Exception", 'File "')

ERROR_REQUESTS = {
    "400-end-before-start": ("POST", "/api/classes", {"start_at": at("11:00")}),
    "400-unknown-room": ("POST", "/api/classes", {"room_id": 999}),
    "400-bad-range": ("GET", "/api/classes?from=2027-03-07&to=2027-03-01", None),
    "400-bad-path-id": ("GET", "/api/classes/abc", None),
    "404-class": ("GET", "/api/classes/99999", None),
    "404-path": ("GET", "/api/nope", None),
    "405-method": ("PATCH", "/api/classes/1", {}),
    "H1-big-student": ("POST", "/api/classes", {"student_ids": [TOO_BIG]}),
    "H2-nul": ("POST", "/api/classes", {"course_name": "A\u0000B"}),
    "H3-overflow": ("GET", "/api/classes?from=9999-12-31&to=9999-12-31", None),
}


@pytest.mark.parametrize("case", list(ERROR_REQUESTS))
def test_e16_error_envelope_and_no_leaks(safe_client, payload, case):
    method, path, override = ERROR_REQUESTS[case]
    kwargs = {}
    if method in ("POST", "PUT"):
        kwargs["json"] = payload(**override)
    elif override is not None:
        kwargs["json"] = override
    r = safe_client.request(method, path, **kwargs)
    assert r.status_code >= 400
    body = r.json()
    allowed = {"error", "message"} | {400: {"fields"}, 409: {"conflicts"}}.get(r.status_code, set())
    assert {"error", "message"} <= set(body) <= allowed
    assert isinstance(body["message"], str) and body["message"]
    for leak in LEAKS:
        assert leak not in r.text, (leak, r.text)
