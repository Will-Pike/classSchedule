"""The conflict engine.

`find_conflicts` runs every check and returns *all* conflicts (it never stops at
the first). It has no side effects: create, update and the dry-run /validate
endpoint all call it. Callers that write must call it inside the same
transaction as the write, after locking the rows involved (see services/classes.py).
"""

from __future__ import annotations

from datetime import datetime

from psycopg import Connection

from app.repositories import conflicts as conflicts_repo
from app.schemas import ClassIn, Conflict, ConflictingClass, ResourceRef


def find_conflicts(
    conn: Connection, candidate: ClassIn, exclude_class_id: int | None = None
) -> list[Conflict]:
    rows = conflicts_repo.detect(
        conn,
        room_id=candidate.room_id,
        instructor_id=candidate.instructor_id,
        student_ids=candidate.student_ids,
        start_at=candidate.start_at,
        end_at=candidate.end_at,
        exclude_id=exclude_class_id,
    )
    return [_to_conflict(row, enrolled=len(candidate.student_ids)) for row in rows]


def _hhmm(dt: datetime) -> str:
    return dt.strftime("%H:%M")


def _to_conflict(row: dict, *, enrolled: int) -> Conflict:
    resource = ResourceRef(id=row["resource_id"], name=row["resource_name"])
    kind = row["type"]

    if kind == "capacity":
        capacity = row["capacity"]
        return Conflict(
            type="capacity",
            resource=resource,
            details={"enrolled": enrolled, "capacity": capacity},
            message=(
                f"{resource.name} holds {capacity}; {enrolled} students are enrolled "
                f"({enrolled - capacity} over)."
            ),
        )

    other = ConflictingClass(
        id=row["class_id"],
        course=row["course_name"],
        start_at=row["start_at"],
        end_at=row["end_at"],
    )
    when = f"{_hhmm(other.start_at)}–{_hhmm(other.end_at)}"
    message = {
        "room": f"{resource.name} is already booked for {other.course}, {when}.",
        "instructor": f"{resource.name} is already teaching {other.course}, {when}.",
        "student": f"{resource.name} is already enrolled in {other.course}, {when}.",
    }[kind]
    return Conflict(type=kind, resource=resource, conflicting_class=other, message=message)
