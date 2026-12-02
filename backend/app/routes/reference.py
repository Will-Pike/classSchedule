"""Read-only lists for the form's dropdowns (seed data only; no management UI)."""

from fastapi import APIRouter, Depends
from psycopg import Connection

from app.db import get_conn
from app.repositories import reference as repo
from app.schemas import PersonOut, RoomOut

router = APIRouter(prefix="/api", tags=["reference"])


@router.get("/rooms", response_model=list[RoomOut])
def rooms(conn: Connection = Depends(get_conn)):
    return repo.list_rooms(conn)


@router.get("/instructors", response_model=list[PersonOut])
def instructors(conn: Connection = Depends(get_conn)):
    return repo.list_instructors(conn)


@router.get("/students", response_model=list[PersonOut])
def students(conn: Connection = Depends(get_conn)):
    return repo.list_students(conn)
