"""HTTP layer for classes: parse, call the service, return. No SQL, no rules."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, Query, Response
from psycopg import Connection

from app.db import get_conn
from app.schemas import ClassDetailOut, ClassIn, ClassOut, ValidateOut
from app.services import classes as service

router = APIRouter(prefix="/api/classes", tags=["classes"])


@router.get("", response_model=list[ClassOut])
def list_classes(
    start: date = Query(alias="from", description="First date, YYYY-MM-DD"),
    end: date = Query(alias="to", description="Last date (inclusive), YYYY-MM-DD"),
    conn: Connection = Depends(get_conn),
):
    return service.list_classes(conn, start, end)


# Declared before /{class_id} routes so "validate" is never read as an id.
@router.post("/validate", response_model=ValidateOut)
def validate_class(
    body: ClassIn,
    exclude_id: int | None = Query(default=None, description="Class being edited"),
    conn: Connection = Depends(get_conn),
):
    return {"conflicts": service.validate_class(conn, body, exclude_id)}


@router.get("/{class_id}", response_model=ClassDetailOut)
def get_class(class_id: int, conn: Connection = Depends(get_conn)):
    return service.get_class(conn, class_id)


@router.post("", response_model=ClassDetailOut, status_code=201)
def create_class(body: ClassIn, conn: Connection = Depends(get_conn)):
    return service.create_class(conn, body)


@router.put("/{class_id}", response_model=ClassDetailOut)
def update_class(class_id: int, body: ClassIn, conn: Connection = Depends(get_conn)):
    return service.update_class(conn, class_id, body)


@router.delete("/{class_id}", status_code=204)
def delete_class(class_id: int, conn: Connection = Depends(get_conn)) -> Response:
    service.delete_class(conn, class_id)
    return Response(status_code=204)
