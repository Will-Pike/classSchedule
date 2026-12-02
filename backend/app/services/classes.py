"""Use cases for classes. Each write runs in one transaction:

    BEGIN
      lock the class row (edits only)
      lock room -> instructor -> students (by id)   <- also checks they exist
      find_conflicts(...)                            <- any? raise -> ROLLBACK, 409
      write class + replace enrollments
    COMMIT

The row locks mean two concurrent saves that share a room, instructor or student
are serialized: the second one waits, then sees the first one's committed class
and reports the conflict. Saves that share nothing don't block each other.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date, datetime, timedelta

from psycopg import Connection
from psycopg import errors as pg_errors

from app.errors import ConflictError, NotFoundError, ValidationError
from app.repositories import classes as classes_repo
from app.repositories import reference as reference_repo
from app.schemas import ClassIn, Conflict
from app.services.conflicts import find_conflicts

MAX_RANGE_DAYS = 62


# ---- Reads -----------------------------------------------------------------


def list_classes(conn: Connection, start: date, end: date) -> list[dict]:
    """Classes on the dates start..end inclusive, sorted by start time."""
    if end < start:
        raise ValidationError({"to": "'to' must be on or after 'from'."})
    if (end - start).days > MAX_RANGE_DAYS:
        raise ValidationError({"to": f"The range can be at most {MAX_RANGE_DAYS} days."})
    begin = datetime.combine(start, datetime.min.time())
    finish = datetime.combine(end + timedelta(days=1), datetime.min.time())
    return classes_repo.list_between(conn, begin, finish)


def get_class(conn: Connection, class_id: int) -> dict:
    found = classes_repo.get(conn, class_id)
    if found is None:
        raise NotFoundError(f"Class {class_id} was not found.")
    return found


# ---- Writes ----------------------------------------------------------------


def create_class(conn: Connection, data: ClassIn) -> dict:
    _check_payload(data)
    with conn.transaction():
        _check_references(conn, data, lock=True)
        _raise_if_conflicts(conn, data, exclude_class_id=None)
        with _constraint_guard():
            class_id = classes_repo.insert(conn, _row(data))
            classes_repo.replace_enrollments(conn, class_id, data.student_ids)
    return get_class(conn, class_id)


def update_class(conn: Connection, class_id: int, data: ClassIn) -> dict:
    """Full update. Every check re-runs, even if only one field changed,
    excluding the class itself so an edit never conflicts with its old self."""
    _check_payload(data)
    with conn.transaction():
        if not classes_repo.lock(conn, class_id):
            raise NotFoundError(f"Class {class_id} was not found.")
        _check_references(conn, data, lock=True)
        _raise_if_conflicts(conn, data, exclude_class_id=class_id)
        with _constraint_guard():
            classes_repo.update(conn, class_id, _row(data))
            classes_repo.replace_enrollments(conn, class_id, data.student_ids)
    return get_class(conn, class_id)


def validate_class(
    conn: Connection, data: ClassIn, exclude_class_id: int | None = None
) -> list[Conflict]:
    """Dry run: the same checks as a save, without writing or locking."""
    _check_payload(data)
    with conn.transaction():
        if exclude_class_id is not None and classes_repo.get(conn, exclude_class_id) is None:
            raise NotFoundError(f"Class {exclude_class_id} was not found.")
        _check_references(conn, data, lock=False)
        return find_conflicts(conn, data, exclude_class_id)


def delete_class(conn: Connection, class_id: int) -> None:
    with conn.transaction():
        if not classes_repo.delete(conn, class_id):
            raise NotFoundError(f"Class {class_id} was not found.")


# ---- Helpers ---------------------------------------------------------------


def _check_payload(data: ClassIn) -> None:
    """Rules that span fields or need no database. 400 on failure."""
    fields: dict[str, str] = {}
    if data.start_at.tzinfo is not None or data.end_at.tzinfo is not None:
        fields["start_at"] = "Use local time without a UTC offset."
    elif data.end_at <= data.start_at:
        fields["end_at"] = "End time must be after start time."
    elif data.start_at.date() != data.end_at.date():
        fields["end_at"] = "A class must start and end on the same day."
    if len(set(data.student_ids)) != len(data.student_ids):
        fields["student_ids"] = "Each student can only be enrolled once."
    if fields:
        raise ValidationError(fields)


def _check_references(conn: Connection, data: ClassIn, *, lock: bool) -> None:
    """Check the room, instructor and students exist, locking them if asked.
    Lock order is fixed (room, instructor, students by id) to avoid deadlocks."""
    fields: dict[str, str] = {}
    if reference_repo.get_room(conn, data.room_id, lock=lock) is None:
        fields["room_id"] = f"Room {data.room_id} does not exist."
    if reference_repo.get_instructor(conn, data.instructor_id, lock=lock) is None:
        fields["instructor_id"] = f"Instructor {data.instructor_id} does not exist."
    found = reference_repo.existing_student_ids(conn, sorted(data.student_ids), lock=lock)
    missing = sorted(set(data.student_ids) - found)
    if missing:
        fields["student_ids"] = f"Unknown student id(s): {', '.join(map(str, missing))}."
    if fields:
        raise ValidationError(fields)


def _raise_if_conflicts(conn: Connection, data: ClassIn, *, exclude_class_id: int | None) -> None:
    conflicts = find_conflicts(conn, data, exclude_class_id)
    if conflicts:
        raise ConflictError(conflicts)  # leaving the transaction block rolls back


@contextmanager
def _constraint_guard() -> Iterator[None]:
    """Map the database's exclusion constraints (the safety net behind
    find_conflicts) to a 409 rather than a 500."""
    try:
        yield
    except pg_errors.ExclusionViolation as exc:
        raise ConflictError(
            [], "This class overlaps another booking for the same room or instructor."
        ) from exc


def _row(data: ClassIn) -> dict:
    return data.model_dump(exclude={"student_ids"})
