# Class Schedule Manager

A small scheduling app: a week view of classes, and a form to create or edit a class. Every save is checked synchronously for **room**, **instructor**, **student** and **capacity** conflicts. If anything clashes, the API returns a `409` that lists *every* conflict in plain language, and the form shows them grouped by type while keeping what you typed.

The conflict engine is the core of the exercise and the most heavily tested part. It runs one SQL round trip, works inside a locked transaction, and has database exclusion constraints behind it as a safety net.

**Stack:** PostgreSQL 16 (docker compose) · FastAPI + Pydantic + raw SQL via psycopg 3 · React 19 + Vite + React Router + TanStack Query · CSS Modules on design tokens.

| Schedule (desktop) | Multiple conflicts on save |
| --- | --- |
| ![Schedule view, desktop](docs/screenshots/schedule-desktop.png) | ![Conflict panel listing an instructor conflict and two student conflicts](docs/screenshots/conflict-desktop.png) |

| Mobile (375 px) | Mobile conflict | Capacity on edit |
| --- | --- | --- |
| ![Schedule view, mobile](docs/screenshots/schedule-mobile.png) | ![Conflict panel, mobile](docs/screenshots/conflict-mobile.png) | ![Edit form with capacity warning](docs/screenshots/form-edit-desktop.png) |

---

## Quick start

**Needs:** Docker, Python 3.11+ (built on 3.11; 3.12 works), Node 20+ (built on 22).

```bash
make install   # backend venv + deps, frontend deps
make db        # start Postgres (also creates the schedule_test database)
make seed      # schema + demo data for the *current* week
make api       # http://localhost:8000   (leave running)
make web       # http://localhost:5173   (in a second terminal)
```

Open **http://localhost:5173/schedule**. Run tests with `make test`.

<details>
<summary>Without make (e.g. Windows PowerShell)</summary>

```powershell
docker compose up -d --wait db

python -m venv backend/.venv
backend/.venv/Scripts/python -m pip install -r backend/requirements-dev.txt   # bin/ instead of Scripts/ on macOS/Linux
cd frontend; npm ci; cd ..

cd backend
.venv/Scripts/python -m db.seed
.venv/Scripts/python -m uvicorn app.main:app --reload --port 8000
# second terminal:
cd frontend; npm run dev
# tests:
cd backend; .venv/Scripts/python -m pytest
```
</details>

Configuration: `DATABASE_URL` and `TEST_DATABASE_URL` (see `.env.example`). The defaults match `docker-compose.yml`, so nothing needs setting. `make seed` is idempotent: it drops and recreates the schema each time, so re-run it to reset the demo.

API docs (OpenAPI) are at http://localhost:8000/docs.

---

## Demo script

The seed is placed in the current week (Monday = today minus its weekday), so the dates below are always this week. Each scenario takes under 30 seconds in the UI. All six also run automatically against the real seed in `backend/tests/test_seed_scenarios.py`, and were checked in a real browser at 1440 px and 375 px.

| # | Seeded setup | Do this | Expected |
| --- | --- | --- | --- |
| 1 | Algebra I, **Mon** 10:00–11:30, B204, Dr. Patel | Add class: Mon 11:00–12:30, **B204**, Mr. Okafor | **409, room:** "B204 is already booked for Algebra I, 10:00–11:30." |
| 2 | Same as #1 | In the same form, change Start to **11:30** and save | **Saved:** adjacent classes are allowed (half-open intervals) |
| 3 | Chemistry, **Tue** 09:00–10:30, Ms. Lin, students incl. Ava Chen and Ben Carter | Add class: Tue 10:00–11:00, A101, **Ms. Lin**, students **Ava Chen + Ben Carter** | **409 with 3 conflicts:** instructor + 2 students, in one response. The live check flags them before you press Save |
| 4 | Lab 3 holds 8 | Add class: Tue 15:00–16:00, **Lab 3**, Prof. García, any **10** students | A warning appears while you pick; on save, **409 capacity:** "Lab 3 holds 8; 10 students are enrolled (2 over)." |
| 5 | Biology, **Wed** 13:00–14:00 | Open Biology, change only the chapter, save | **Saved:** an edit never conflicts with itself |
| 6 | Physics, **Wed** 14:00–15:00, A101, 13 students | Open Physics, change the room to **B204** (holds 12), save | **409 capacity on edit:** "B204 holds 12; 13 students are enrolled (1 over)." |

Also worth a look: Biology (13:00–14:00) and Physics (14:00–15:00) are back to back in A101 in the seed itself, and weekends show the empty state.

Or with curl (Tue = this week's Tuesday):

```bash
curl -s -X POST localhost:8000/api/classes -H 'content-type: application/json' -d '{
  "course_name": "Demo", "room_id": 1, "instructor_id": 3,
  "start_at": "<TUE>T10:00", "end_at": "<TUE>T11:00", "student_ids": [1, 2]}'
```

---

## Architecture

```
backend/
  app/
    main.py               app wiring: pool, routers, error handlers
    errors.py             domain errors -> one JSON error envelope (400/404/409/500)
    schemas.py            Pydantic request/response models
    routes/               HTTP only: parse, call a service, return
      classes.py            /api/classes  (list, get, create, update, delete, validate)
      reference.py          /api/rooms, /api/instructors, /api/students
    services/             rules and transactions
      conflicts.py          find_conflicts(): the conflict engine (pure, no writes)
      classes.py            create/update/validate: lock -> detect -> write, one transaction
    repositories/         all SQL lives here
      conflicts.py          the detection query (one UNION ALL)
      classes.py            week list (COUNT/GROUP BY), get, insert, update, enrollments
      reference.py          dropdown lists + locking lookups
  db/
    schema.sql            tables, CHECK + EXCLUDE constraints, indexes (commented)
    seed.py               idempotent, week-relative demo data
  tests/                  integration tests against real Postgres (schedule_test)
frontend/src/
  styles/tokens.css       every colour, size and spacing value
  api/                    fetch client, types, TanStack Query hooks
  lib/dates.ts            calendar helpers (no date library)
  components/ui/          Button, Field, Modal, Spinner, EmptyState, ErrorBanner, Toast, Icon
  features/schedule/      SchedulePage, WeekNav, ClassList, ClassCard
  features/classForm/     ClassFormDialog, ClassForm, StudentMultiSelect, ConflictPanel, formModel
```

**Request flow:** `route` → `service` → `repository` → PostgreSQL. Routes contain no rules and no SQL; services own transactions; repositories never commit.

### API

| Method | Path | Success | Errors |
| --- | --- | --- | --- |
| GET | `/api/classes?from=YYYY-MM-DD&to=YYYY-MM-DD` | 200, classes in range with room, instructor, `enrolled_count` | 400 |
| GET | `/api/classes/{id}` | 200, plus `student_ids` | 404 |
| POST | `/api/classes` | 201 | 400, 409 |
| PUT | `/api/classes/{id}` | 200 (full update) | 400, 404, 409 |
| POST | `/api/classes/validate[?exclude_id=]` | 200 `{conflicts: [...]}` (dry run, no write) | 400, 404 |
| DELETE | `/api/classes/{id}` | 204 | 404 |
| GET | `/api/rooms`, `/api/instructors`, `/api/students` | 200 | |

Every error uses one envelope: `{"error": "<code>", "message": "<sentence>"}`. A 400 adds `fields: {name: message}`, and a 409 adds `conflicts: [...]`:

```json
{
  "error": "schedule_conflict",
  "message": "This class has 3 scheduling conflicts.",
  "conflicts": [
    {"type": "instructor", "resource": {"id": 3, "name": "Ms. Lin"},
     "conflicting_class": {"id": 4, "course": "Chemistry", "start_at": "2026-12-01T09:00:00", "end_at": "2026-12-01T10:30:00"},
     "message": "Ms. Lin is already teaching Chemistry, 09:00–10:30."},
    {"type": "student", "resource": {"id": 1, "name": "Ava Chen"}, "conflicting_class": {"id": 4, "...": "..."},
     "message": "Ava Chen is already enrolled in Chemistry, 09:00–10:30."},
    {"type": "capacity", "resource": {"id": 3, "name": "Lab 3"}, "details": {"enrolled": 10, "capacity": 8},
     "message": "Lab 3 holds 8; 10 students are enrolled (2 over)."}
  ]
}
```

The UI renders conflicts from `type`, `resource` and `conflicting_class`, and never parses the message strings. A 500 is caught by one global handler, which logs the stack trace and returns only `{"error": "internal_error", "message": "Something went wrong. Please try again."}`.

---

## Conflict detection

**Overlap rule:** intervals are half-open, `[start, end)`. Two classes overlap iff `existing.start_at < new.end_at AND existing.end_at > new.start_at`. That one predicate gives the brief's three examples exactly:

| A | B | Result |
| --- | --- | --- |
| 10:00–11:30 | 11:00–12:30 | conflict |
| 10:00–11:00 | 11:00–12:00 | no conflict (11:00 > 11:00 is false) |
| 10:00–11:30 | 10:00–11:30 | conflict |

**One query, all conflicts.** [`repositories/conflicts.py`](backend/app/repositories/conflicts.py) is a single `UNION ALL` with four branches: room, instructor, students (`student_id = ANY(:ids)`) and capacity (`cardinality(:ids) > rooms.capacity`). It returns every conflict in one round trip, with no N+1 queries and nothing loaded into Python to compare. When editing, each branch has `c.id <> :exclude_id`, so a class never conflicts with itself. Each branch is served by an index: `(room_id, start_at, end_at)`, `(instructor_id, start_at, end_at)` and `enrollments (student_id, class_id)`.

[`services/conflicts.py`](backend/app/services/conflicts.py) turns rows into typed `Conflict` objects with readable messages. Create, update and the dry-run `/validate` all call the same `find_conflicts()`.

**Check-then-write is atomic.** "Synchronously before saving" is only safe if two concurrent saves can't both pass the check. Each write in [`services/classes.py`](backend/app/services/classes.py) runs in one transaction:

```
BEGIN
  SELECT ... FROM classes  WHERE id = :id FOR UPDATE           -- edits only (404 if missing)
  SELECT ... FROM rooms    WHERE id = :room_id FOR UPDATE      -- also the "does it exist" check
  SELECT ... FROM instructors WHERE id = :instructor_id FOR UPDATE
  SELECT ... FROM students WHERE id = ANY(:ids) ORDER BY id FOR UPDATE
  <detection query>          -- any rows -> raise -> ROLLBACK -> 409
  INSERT/UPDATE classes; DELETE + INSERT enrollments
COMMIT
```

Two saves that share a room, instructor or student are serialized: the second waits, then sees the first one's committed class and reports the conflict. Saves that share nothing never block each other. Locks are always taken in the same order (class → room → instructor → students by id), so two saves can't deadlock.

**Safety net in the schema.** [`schema.sql`](backend/db/schema.sql) adds `EXCLUDE USING gist (room_id WITH =, tsrange(start_at, end_at) WITH &&)` and the same for `instructor_id`. With these, the database itself refuses a double booking even from a raw `INSERT` that skips the API. `tsrange` defaults to `[)`, so adjacent classes still pass. A violation (`23P01`) is mapped to a 409. Students can't be covered this way without copying class times into `enrollments`; the row locks cover them instead. CHECK constraints also enforce `end_at > start_at`, a single day per class, a non-empty course name and `capacity > 0`.

**Proof.** `tests/test_concurrency.py` starts 8 threads at once. They book the same student at the same time, each in a different room with a different instructor, so the exclusion constraints can't help and only the locks stand in the way. Exactly one save succeeds. With the locks turned off (`FOR UPDATE` removed), the test failed in 3 out of 3 runs: several saves got through.

---

## Decisions and assumptions

The brief leaves these open. Each one is a deliberate choice, and each is easy to change.

| Gap in the brief | What I did | Why |
| --- | --- | --- |
| Designs held back | Phase 1 is a functional design: every colour, size and spacing value is a token in `tokens.css`, and components read only tokens | Phase 2 (matching the real designs) becomes mostly a token swap, plus layout tweaks where structure differs |
| "Selected date (week navigation)" | A Mon–Sun week strip with prev/next week and Today; picking a day lists that day's classes; dots mark days that have classes; the date is in the URL (`?date=`) | Covers both readings. Refresh, back button and shared links all work |
| Database | PostgreSQL in docker compose | Shows `tsrange` + `EXCLUDE`, `FOR UPDATE` and `ANY(array)`. Reviewers need Docker either way |
| Time model | `TIMESTAMP WITHOUT TIME ZONE` in one institution-local zone; a class can't cross midnight (CHECK); the API rejects datetimes with an offset | Keeps overlap maths simple and unambiguous |
| Overlap rule | Half-open `[start, end)` | Matches all three examples in the brief |
| Capacity | Enrolled count must be **≤** capacity; equal is allowed | "Cannot exceed" |
| Editing | `PUT` is a full update. Every check re-runs, excluding the class itself, so changing only the room still re-checks capacity | Otherwise an edit would conflict with itself or skip checks |
| Rooms, instructors, students | Seed data with read-only list endpoints | Not required; avoids scope creep |
| Delete | Included (`DELETE` + a button in the edit form) | Cheap, and useful while demoing |
| Auth, recurrence, multi-tenancy | Out of scope | Not mentioned in the brief |
| "Efficient enough for production" | One indexed query for all conflict types; one `GROUP BY` query per week view; no N+1; range capped at 62 days | What the phrase most likely tests |
| "Synchronously before saving" | Detect and write in the same transaction, under row locks | Rules out the check-then-write race |
| 400 vs 422 | Pydantic's validation errors are re-shaped into the same 400 envelope (`fields`) | One error shape for the UI |
| Seed in the current week | Seed dates are relative to this week's Monday. If seeded on a weekend, one extra class is added for "today" | `/schedule` never opens on an empty page |

### Stretch goals done

- **Live conflict checks:** while the form is edited, a debounced call to `POST /api/classes/validate` (the same engine, no write) shows conflicts before you press Save.
- **Concurrency test** that proves the locking.
- Links from each conflict to the other class.

### Cut or not done

- 7-column desktop week view: the single-day list is used at every width (plan cut line 2).
- "Next free slot" suggestions and drag-and-drop.
- Frontend unit tests. The UI was checked end to end instead, with a Playwright script that ran all six demo scenarios, client validation, URL state and the 375 px layout against the running app. That script isn't committed, to keep the dev dependencies small; it would be the first thing to add as CI E2E tests.

---

## Tests

```bash
make test          # or: cd backend && .venv/Scripts/python -m pytest
```

45 integration tests run against a real Postgres database (`schedule_test`, created by docker compose and never the dev database):

- `test_conflicts.py`: the brief's three overlap examples (named after them), containment both ways, other days, each conflict type, one student hitting two classes (two entries), capacity at and over the limit, zero students, all four types at once, edits (excluding self, moving into a conflict, changing only the room or only the students), and dry-run validation.
- `test_api.py`: 400 cases (end ≤ start, spanning midnight, unknown room/instructor/students, duplicate students, malformed body, bad date range), the exact 409 body, **nothing written after a 409**, failed edits leave enrollments untouched, the `EXCLUDE` safety net, 404s, a 500 that leaks nothing, list/get/reference/delete.
- `test_seed_scenarios.py`: the seed has no conflicts, and all six README demo scenarios work as written.
- `test_concurrency.py`: 8 simultaneous saves; exactly one wins.

Lint: `make lint` (ruff + ruff format; eslint + prettier + `tsc`).

---

## What I'd do next

1. **Time zones:** store `timestamptz` plus an institution zone, and handle DST in the week view.
2. **Recurring classes** (weekly series with exceptions), with conflict checks across the whole series.
3. **Auth and roles:** who can schedule, and an audit log of changes.
4. **Exclusion constraints for students:** denormalize `(student_id, tsrange)` into `enrollments`, maintained by trigger, so the database enforces every rule on its own.
5. **"Next free slot" suggestions:** the first gap where the room, instructor and all students are free, using `generate_series` and the same predicate.
6. **E2E tests in CI** (Playwright), and frontend unit tests for `formModel.ts` and `dates.ts`.
7. Pagination or virtualisation if a day ever holds hundreds of classes. A 7-column week grid on desktop.
8. Migrations (Alembic or sqitch) instead of drop-and-recreate.

## Design deltas (phase 2)

To fill in when the real designs arrive: one line per change, with the token or component it touched.

| Screen | Delta | Change made |
| --- | --- | --- |
| | | |

---

*AI usage: built with Claude Code as a pair programmer (planning, implementation, tests and this README), as the brief encourages. The tests and browser checks described above were actually run.*
