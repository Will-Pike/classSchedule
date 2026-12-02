from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.db import create_pool


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.pool = create_pool()
    try:
        yield
    finally:
        app.state.pool.close()


app = FastAPI(title="Class Schedule Manager", lifespan=lifespan)


@app.get("/health")
def health() -> dict:
    with app.state.pool.connection() as conn:
        conn.execute("SELECT 1")
    return {"status": "ok"}
