"""Integration-test fixtures. Tests run against a real PostgreSQL database
(`schedule_test`, created by docker compose), never the dev database."""

from __future__ import annotations

import os

os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL", "postgresql://schedule:schedule@localhost:5432/schedule_test"
)

from dataclasses import dataclass  # noqa: E402
from pathlib import Path  # noqa: E402

import psycopg  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from psycopg.rows import dict_row  # noqa: E402

from app.main import app  # noqa: E402

SCHEMA = Path(__file__).resolve().parents[1] / "db" / "schema.sql"
DAY = "2027-03-01"  # a Monday, far from the seeded dev week


def at(hhmm: str, day: str = DAY) -> str:
    return f"{day}T{hhmm}:00"


@dataclass
class Ref:
    """Ids of the reference rows every test starts with."""

    rooms: dict[str, int]
    instructors: dict[str, int]
    students: dict[str, int]


def connect() -> psycopg.Connection:
    return psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row, autocommit=True)


@pytest.fixture(scope="session", autouse=True)
def schema() -> None:
    with connect() as conn:
        conn.execute(SCHEMA.read_text(encoding="utf-8"))


@pytest.fixture
def conn() -> psycopg.Connection:
    with connect() as c:
        yield c


@pytest.fixture
def ref(conn: psycopg.Connection) -> Ref:
    conn.execute(
        "TRUNCATE enrollments, classes, students, instructors, rooms RESTART IDENTITY CASCADE"
    )

    def insert(table: str, cols: str, rows: list[tuple]) -> dict[str, int]:
        ph = ", ".join(["%s"] * len(rows[0]))
        return {
            row[0]: conn.execute(
                f"INSERT INTO {table} ({cols}) VALUES ({ph}) RETURNING id", row
            ).fetchone()["id"]
            for row in rows
        }

    return Ref(
        rooms=insert("rooms", "name, capacity", [("A101", 30), ("B204", 12), ("Lab 3", 8)]),
        instructors=insert("instructors", "name", [("Dr. Patel",), ("Mr. Okafor",), ("Ms. Lin",)]),
        students=insert(
            "students",
            "name",
            [
                (n,)
                for n in [
                    "Ava Chen",
                    "Ben Carter",
                    "Chloe Nguyen",
                    "Diego Ramos",
                    "Ella Johnson",
                    "Farah Khan",
                    "Gabe Wilson",
                    "Hana Sato",
                    "Isaac Brown",
                    "Jade Kim",
                    "Kofi Mensah",
                    "Lena Fischer",
                ]
            ],
        ),  # fmt: skip
    )


@pytest.fixture(scope="session")
def client() -> TestClient:
    with TestClient(app) as c:
        yield c


@pytest.fixture
def payload(ref: Ref):
    """Build a class payload: payload(start="10:00", end="11:00", room="B204", ...)."""

    def build(
        start: str = "10:00",
        end: str = "11:00",
        room: str = "A101",
        instructor: str = "Dr. Patel",
        students: list[str] | None = None,
        course: str = "Algebra I",
        day: str = DAY,
        **extra,
    ) -> dict:
        return {
            "course_name": course,
            "chapter": "Ch. 1",
            "room_id": ref.rooms[room],
            "instructor_id": ref.instructors[instructor],
            "start_at": at(start, day),
            "end_at": at(end, day),
            "student_ids": [ref.students[s] for s in (students or [])],
            **extra,
        }

    return build


@pytest.fixture
def create(client: TestClient, payload):
    """Create a class through the API and return its JSON (asserts 201)."""

    def make(**kwargs) -> dict:
        r = client.post("/api/classes", json=payload(**kwargs))
        assert r.status_code == 201, r.json()
        return r.json()

    return make
