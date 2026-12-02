# Convenience targets. Each one is a single command you can also run by hand
# (see README "Quick start" for the plain commands, e.g. on Windows without make).

ifeq ($(OS),Windows_NT)
  VENV_BIN := backend/.venv/Scripts
else
  VENV_BIN := backend/.venv/bin
endif
PY := $(abspath $(VENV_BIN))/python

.PHONY: install db seed api web test lint fmt

install:            ## Python venv + backend deps, frontend deps
	python3 -m venv backend/.venv || python -m venv backend/.venv
	$(PY) -m pip install -r backend/requirements-dev.txt
	cd frontend && npm ci

db:                 ## Start PostgreSQL (docker) and wait until it's healthy
	docker compose up -d --wait db

seed:               ## Recreate the schema and load demo data for the current week
	cd backend && $(PY) -m db.seed

api:                ## FastAPI on :8000 (auto-reload)
	cd backend && $(PY) -m uvicorn app.main:app --reload --port 8000

web:                ## Vite dev server on :5173 (proxies /api to :8000)
	cd frontend && npm run dev

test:               ## Backend test suite (uses the schedule_test database)
	cd backend && $(PY) -m pytest

lint:               ## ruff + eslint + prettier + type check
	cd backend && $(PY) -m ruff check . && $(PY) -m ruff format --check .
	cd frontend && npm run lint && npm run format:check && npm run typecheck

fmt:
	cd backend && $(PY) -m ruff format . && $(PY) -m ruff check --fix .
	cd frontend && npm run format
