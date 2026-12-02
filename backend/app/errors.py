"""Domain errors and the one place that turns them into the JSON error envelope.

Every error response has the same shape:

    {"error": "<machine code>", "message": "<human sentence>", ...extra}

400 adds `fields: {name: message}`, 409 adds `conflicts: [...]`.
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING, Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

if TYPE_CHECKING:
    from app.schemas import Conflict

log = logging.getLogger("app")


class AppError(Exception):
    status_code = 500
    code = "internal_error"

    def __init__(self, message: str):
        super().__init__(message)
        self.message = message

    def body(self) -> dict[str, Any]:
        return {"error": self.code, "message": self.message}


class ValidationError(AppError):
    status_code = 400
    code = "validation_error"

    def __init__(self, fields: dict[str, str], message: str = "Some fields are invalid."):
        super().__init__(message)
        self.fields = fields

    def body(self) -> dict[str, Any]:
        return {**super().body(), "fields": self.fields}


class NotFoundError(AppError):
    status_code = 404
    code = "not_found"


class ConflictError(AppError):
    status_code = 409
    code = "schedule_conflict"

    def __init__(self, conflicts: list[Conflict], message: str | None = None):
        n = len(conflicts)
        default = f"This class has {n} scheduling conflict{'s' if n != 1 else ''}."
        super().__init__(message or default)
        self.conflicts = conflicts

    def body(self) -> dict[str, Any]:
        return {
            **super().body(),
            "conflicts": [c.model_dump(mode="json", exclude_none=True) for c in self.conflicts],
        }


def _json(status: int, body: dict[str, Any]) -> JSONResponse:
    return JSONResponse(status_code=status, content=body)


def _field_name(loc: tuple) -> str:
    # ("body", "start_at") -> "start_at"; ("body", "student_ids", 2) -> "student_ids";
    # ("query", "from") -> "from"; ("body",) -> "body"
    return str(loc[1]) if len(loc) > 1 else str(loc[0])


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def app_error(_: Request, exc: AppError) -> JSONResponse:
        return _json(exc.status_code, exc.body())

    @app.exception_handler(RequestValidationError)
    async def request_validation(_: Request, exc: RequestValidationError) -> JSONResponse:
        fields: dict[str, str] = {}
        for err in exc.errors():
            fields.setdefault(_field_name(tuple(err["loc"])), err["msg"])
        return _json(400, ValidationError(fields).body())

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = "not_found" if exc.status_code == 404 else "http_error"
        return _json(exc.status_code, {"error": code, "message": str(exc.detail)})

    @app.exception_handler(Exception)
    async def unhandled(request: Request, exc: Exception) -> JSONResponse:
        # Full details go to the log, never to the client.
        log.exception("Unhandled error on %s %s", request.method, request.url.path)
        return _json(
            500, {"error": "internal_error", "message": "Something went wrong. Please try again."}
        )
