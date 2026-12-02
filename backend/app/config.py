import os

DEFAULT_DATABASE_URL = "postgresql://schedule:schedule@localhost:5432/schedule"


def database_url() -> str:
    """Read at call time so tests can point the app at a separate database."""
    return os.environ.get("DATABASE_URL", DEFAULT_DATABASE_URL)
