"""Request and response models (Pydantic). Shape checks only; rules that need
the database or more than one field live in app/services."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ClassIn(BaseModel):
    """Payload for create, full update and dry-run validation."""

    model_config = ConfigDict(str_strip_whitespace=True)

    course_name: str = Field(min_length=1, max_length=200)
    chapter: str = Field(default="", max_length=200)
    room_id: int
    instructor_id: int
    start_at: datetime
    end_at: datetime
    student_ids: list[int] = Field(default_factory=list)


class RoomOut(BaseModel):
    id: int
    name: str
    capacity: int


class PersonOut(BaseModel):
    id: int
    name: str


class ClassOut(BaseModel):
    id: int
    course_name: str
    chapter: str
    start_at: datetime
    end_at: datetime
    room: RoomOut
    instructor: PersonOut
    enrolled_count: int


class ClassDetailOut(ClassOut):
    student_ids: list[int]


# ---- Conflicts -------------------------------------------------------------

ConflictType = Literal["room", "instructor", "student", "capacity"]


class ResourceRef(BaseModel):
    id: int
    name: str


class ConflictingClass(BaseModel):
    id: int
    course: str
    start_at: datetime
    end_at: datetime


class Conflict(BaseModel):
    type: ConflictType
    resource: ResourceRef
    conflicting_class: ConflictingClass | None = None
    details: dict[str, int] | None = None
    message: str


class ValidateOut(BaseModel):
    conflicts: list[Conflict]
