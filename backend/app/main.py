"""App entry point: wiring only (pool, routers, error handlers).

Request flow: routes/ (HTTP) -> services/ (rules, transactions) ->
repositories/ (SQL) -> PostgreSQL.
"""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.db import create_pool
from app.errors import install_error_handlers
from app.routes import classes, reference

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.pool = create_pool()
    try:
        yield
    finally:
        app.state.pool.close()


app = FastAPI(title="Class Schedule Manager", lifespan=lifespan)
install_error_handlers(app)
app.include_router(classes.router)
app.include_router(reference.router)


@app.get("/health")
def health() -> dict:
    with app.state.pool.connection() as conn:
        conn.execute("SELECT 1")
    return {"status": "ok"}
