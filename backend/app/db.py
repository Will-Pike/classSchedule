"""Connection pool and the per-request connection dependency."""

from collections.abc import Iterator

from fastapi import Request
from psycopg import Connection
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from app.config import database_url


def create_pool() -> ConnectionPool:
    return ConnectionPool(
        conninfo=database_url(),
        min_size=1,
        max_size=10,
        # autocommit: plain reads don't leave a transaction open, and every
        # `with conn.transaction():` in the services is a real BEGIN/COMMIT.
        kwargs={"row_factory": dict_row, "autocommit": True},
        open=True,
    )


def get_conn(request: Request) -> Iterator[Connection]:
    """One pooled connection per request. Services own their transactions."""
    pool: ConnectionPool = request.app.state.pool
    with pool.connection() as conn:
        yield conn
