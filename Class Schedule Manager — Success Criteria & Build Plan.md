# Class Schedule Manager — Success Criteria & Build Plan

Dec 2, 2026 · @Will Pike

## Summary

Success means a reviewer can clone the repo, run one or two commands, open `/schedule`, and watch a correct, well-explained 409 come back for every conflict type, all within about 3 hours of work. The conflict engine is the core of the exercise. It should be the most polished, best-tested part of the submission. Everything else exists to show it off.

The brief says it grades approach and code quality over completeness, so a clear README covering decisions, assumptions and what you cut is part of the deliverable. Without one, the reviewer has to guess.

**Design approach:** the reference designs are being held back on purpose. Phase 1 is a functional design derived from the requirements. Phase 2 brings it in line with the real designs. To keep phase 2 cheap, put every visual decision in design tokens and small presentational components, so restyling means swapping tokens rather than rewriting screens.

Nothing below comes from the evaluators. It is inferred from the wording of the brief, and every assumption is marked so you can change it.

## What evaluators are likely scoring

The brief spends most of its words on conflict detection and SQL, so those probably carry the most weight. These weights are my estimates. If your strength is frontend, shift time toward it, since the brief tells you to "prioritize the work that highlights your strengths".

| Area | Est. weight | What a strong submission shows | Evidence to leave behind |
| --- | --- | --- | --- |
| Conflict detection correctness | 30% | All 4 types, correct overlap boundaries, all conflicts returned together, edits exclude the class itself | Tests named after the brief's 3 overlap examples; a demo script |
| SQL and data model | 20% | Normalized schema, FKs, CHECK constraints, overlap predicate in SQL, indexes, COUNT/GROUP BY, transactions | `schema.sql` with comments; the detection query readable in one place |
| Backend structure and errors | 15% | Routes → services → repositories; 400 / 409 / 500 with a consistent JSON error shape | Folder layout; one error handler |
| Frontend fidelity and UX | 20% | Clean schedule view, form validation, loading and error states, conflicts shown per field, mobile layout | Screenshots in the README (desktop and mobile) |
| Approach and communication | 15% | Stated assumptions, tradeoffs, what you'd do next, small commits | README "Decisions" section; git history |

Tests are listed as a stretch goal, but a handful of conflict-engine tests is the cheapest way to prove correctness. Treat them as core.

## Gaps in the brief and the assumptions to make

You can't ask the evaluators, so pick a reasonable answer for each gap, build to it, and list it in the README. A wrong but clearly stated assumption costs little. A silent one reads as a miss.

| Gap | Recommended assumption | Why |
| --- | --- | --- |
| Designs withheld for now (deliberate) | Phase 1: design from functionality (screens and states listed in the Frontend plan). Phase 2: iterate to match the real designs by changing tokens and component styles | Gets the structure right first; a token-driven UI makes the later pixel-perfect pass fast |
| "Selected date (week navigation)" | A week strip (Mon–Sun) with prev/next week and Today. Selecting a day shows that day's cards. On desktop, optionally show all 7 days as columns | Satisfies both readings: a selected date and week navigation |
| Database | **PostgreSQL via `docker compose`** if you're comfortable with it. Otherwise SQLite with zero setup | Postgres lets you show `tsrange` plus `EXCLUDE` constraints and row locks. SQLite is easier for reviewers to run |
| Time model | `start_at` / `end_at` timestamps without time zone, one institution-local time zone, a class can't cross midnight | Keeps overlap math simple. Mention time zones as future work |
| Overlap rule | Half-open intervals `[start, end)`: conflict iff `a.start < b.end AND b.start < a.end` | Matches all 3 examples in the brief exactly |
| Capacity rule | Enrolled count must be **≤** capacity (equal is allowed) | "Cannot exceed" |
| Editing | Re-validate everything, excluding the class being edited. Changing only the room still re-checks capacity | Otherwise every edit conflicts with itself |
| Delete class | Optional; include it if time allows | Not required by the brief |
| Managing rooms, instructors, students | Seed data only, with read-only list endpoints | Not required; avoids scope creep |
| Auth, recurrence, multi-tenant | Out of scope | Not mentioned |
| "Efficient enough for production" | One query per conflict type (or one `UNION ALL`), indexed, no N+1 queries, no loading all classes into Python | That's what the phrase is likely testing |
| "Synchronously before saving" | Detect and write in the **same transaction** with a lock, so two concurrent saves can't both pass | The race condition is likely what a senior reviewer is probing |

**Decide before you start:** Postgres or SQLite; FastAPI or Flask; Vite plus React Router; plain `fetch` hooks or TanStack Query. Default suggestion: Postgres, FastAPI with Pydantic and raw SQL via psycopg or SQLAlchemy Core, and Vite with React Router and TanStack Query. Raw SQL shows the SQL skills the brief asks for better than an ORM would.

## Definition of done

The submission is done when every box below is ticked. Each item is something a reviewer can check in under a minute.

**Run it**

- [ ] A fresh clone runs following the README alone: DB up, schema plus seed, API, frontend
- [ ] The seed lands in the current week, so `/schedule` opens showing classes, not an empty page

**Schedule view**

- [ ] `/schedule` shows classes for the selected date, sorted by start time
- [ ] Each card shows course, chapter/topic, start–end, room, instructor
- [ ] Prev/next week and Today work, and the selected date is in the URL (`?date=YYYY-MM-DD`)
- [ ] Clear loading, empty ("No classes") and error states
- [ ] Usable at 375 px and at 1440 px wide

**Create / edit**

- [ ] "Add Class" opens a blank form; clicking a card opens it prefilled
- [ ] Fields: course, chapter, date, start, end, room, instructor, students (multi-select)
- [ ] Client-side checks: required fields, end after start, warning when students exceed the selected room's capacity
- [ ] Save button disabled while saving; on success the view refreshes and shows the change
- [ ] On 409, every conflict is listed in plain language, and the form keeps the user's input

**API and engine**

- [ ] Room, instructor, student and capacity conflicts are all detected
- [ ] Adjacent classes (10:00–11:00 and 11:00–12:00) are allowed
- [ ] Several conflicts come back in one response, not just the first one
- [ ] Editing a class never conflicts with itself
- [ ] 400 for bad input, 409 for conflicts, 500 with a generic message (details logged, not leaked)
- [ ] Check and write happen in one transaction

**Repo**

- [ ] `schema.sql` (or migrations), `seed` script, README
- [ ] Tests for the conflict engine pass with one command

## Conflict engine spec

One pure service function, `find_conflicts(candidate, exclude_class_id=None) -> list[Conflict]`, runs every check and returns all conflicts. It does not stop at the first one. Create, update and an optional dry-run endpoint all call it.

**Overlap rule:** two classes overlap when `existing.start_at < :new_end AND existing.end_at > :new_start`. This one predicate covers all three examples in the brief:

| Class A | Class B | Expected | Predicate result |
| --- | --- | --- | --- |
| 10:00–11:30 | 11:00–12:30 | Conflict | 10:00 < 12:30 and 11:30 > 11:00 → true |
| 10:00–11:00 | 11:00–12:00 | No conflict | 11:00 > 11:00 is false → false |
| 10:00–11:30 | 10:00–11:30 | Conflict | true |

**Order of checks**

1. Validate the payload (400): required fields, `end > start`, same calendar day, room/instructor/student IDs exist, no duplicate students.
2. Room conflict: other classes in the same room that overlap.
3. Instructor conflict: other classes with the same instructor that overlap.
4. Student conflicts: for each enrolled student, other classes they're enrolled in that overlap.
5. Capacity: `len(student_ids) > rooms.capacity`.
6. Any conflicts → roll back and return 409 with the full list. None → write the class and enrollments, commit, return 201/200.

**Edge cases to handle and test**

- Editing excludes the class itself (`c.id <> :exclude_id`)
- Editing only the room or only the enrollment re-runs every check
- Zero students is valid
- Enrollment equal to capacity is valid; one over is a conflict
- One student conflicting with two classes produces two entries
- One new class can hit all four conflict types at once

**409 response shape** (keep it consistent and machine-readable, so the UI can render it without parsing strings):

```json
{
  "error": "schedule_conflict",
  "message": "This class conflicts with 3 existing bookings.",
  "conflicts": [
    {"type": "room", "resource": {"id": 2, "name": "Room B204"},
     "conflicting_class": {"id": 7, "course": "Algebra I", "start_at": "2026-12-07T10:00", "end_at": "2026-12-07T11:30"},
     "message": "Room B204 is booked for Algebra I, 10:00–11:30."},
    {"type": "instructor", "resource": {"id": 1, "name": "Dr. Patel"}, "conflicting_class": {"id": 7}, "message": "..."},
    {"type": "student", "resource": {"id": 11, "name": "Ava Chen"}, "conflicting_class": {"id": 9}, "message": "..."},
    {"type": "capacity", "resource": {"id": 3, "name": "Lab 3"}, "details": {"enrolled": 10, "capacity": 8}, "message": "Lab 3 holds 8; 10 students enrolled."}
  ]
}
```

**Status codes:** 400 uses the same envelope with `error: "validation_error"` and `fields: {name: msg}`. 404 for an unknown class ID on edit. 500 is caught by one global handler and returns `error: "internal_error"` with no stack trace.

**Optional, cheap and impressive:** `POST /api/classes/validate` runs the same function without writing. The form can then show conflicts live as the user edits. That partly covers the "real-time conflict updates" and "resolution suggestions" stretch goals without needing WebSockets.

## Data model and SQL

Five tables cover the brief. Keep constraints in the database as a second line of defense behind the service layer.

```sql
CREATE TABLE rooms       (id SERIAL PRIMARY KEY, name TEXT NOT NULL UNIQUE, capacity INT NOT NULL CHECK (capacity > 0));
CREATE TABLE instructors (id SERIAL PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE students    (id SERIAL PRIMARY KEY, name TEXT NOT NULL);

CREATE TABLE classes (
  id            SERIAL PRIMARY KEY,
  course_name   TEXT NOT NULL,
  chapter       TEXT NOT NULL DEFAULT '',
  room_id       INT  NOT NULL REFERENCES rooms(id),
  instructor_id INT  NOT NULL REFERENCES instructors(id),
  start_at      TIMESTAMP NOT NULL,
  end_at        TIMESTAMP NOT NULL,
  CHECK (end_at > start_at),
  CHECK (start_at::date = end_at::date)
);

CREATE TABLE enrollments (
  class_id   INT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id INT NOT NULL REFERENCES students(id),
  PRIMARY KEY (class_id, student_id)
);

-- Indexes that serve the overlap queries and the week view
CREATE INDEX ix_classes_room_time       ON classes (room_id, start_at, end_at);
CREATE INDEX ix_classes_instructor_time ON classes (instructor_id, start_at, end_at);
CREATE INDEX ix_classes_start           ON classes (start_at);
CREATE INDEX ix_enrollments_student     ON enrollments (student_id, class_id);
```

**Detection query.** One `UNION ALL` round trip returns every row-level conflict. Capacity is a simple comparison against `rooms.capacity`.

```sql
WITH cand AS (SELECT :start_at AS s, :end_at AS e)
SELECT 'room' AS type, r.id AS resource_id, r.name AS resource_name, c.id, c.course_name, c.start_at, c.end_at
FROM classes c JOIN rooms r ON r.id = c.room_id, cand
WHERE c.room_id = :room_id AND c.start_at < cand.e AND c.end_at > cand.s AND c.id <> :exclude_id
UNION ALL
SELECT 'instructor', i.id, i.name, c.id, c.course_name, c.start_at, c.end_at
FROM classes c JOIN instructors i ON i.id = c.instructor_id, cand
WHERE c.instructor_id = :instructor_id AND c.start_at < cand.e AND c.end_at > cand.s AND c.id <> :exclude_id
UNION ALL
SELECT 'student', st.id, st.name, c.id, c.course_name, c.start_at, c.end_at
FROM enrollments en
JOIN classes c  ON c.id = en.class_id
JOIN students st ON st.id = en.student_id, cand
WHERE en.student_id = ANY(:student_ids) AND c.start_at < cand.e AND c.end_at > cand.s AND c.id <> :exclude_id;
```

Use `-1` (or `COALESCE`) for `exclude_id` on create. In SQLite, replace `ANY(:ids)` with an expanded `IN (...)` list.

**Aggregates (COUNT / GROUP BY).** The week-view list query returns `COUNT(en.student_id) AS enrolled_count` with `GROUP BY c.id, r.id, i.id`. Cards can then show "12/30", and the brief's aggregate requirement is met naturally.

**Transactions and races**

- **Postgres:** `BEGIN` → `SELECT ... FROM rooms WHERE id = :room_id FOR UPDATE` plus `instructors ... FOR UPDATE` (lock in ID order to avoid deadlocks), or use `SERIALIZABLE` with one retry → detect → write class → replace enrollments → `COMMIT`.
- **Bonus safety net:** `CREATE EXTENSION btree_gist;` then `EXCLUDE USING gist (room_id WITH =, tsrange(start_at, end_at) WITH &&)`, with the same for `instructor_id`. `tsrange` defaults to `[)`, so adjacent classes pass. Map a violation (`23P01`) to a 409. Students can't be covered this way without copying times into `enrollments`; say so in the README.
- **SQLite:** `BEGIN IMMEDIATE` serializes writers, which is enough here. State this in the README.
- Updates: in one transaction, `UPDATE classes`, then `DELETE FROM enrollments WHERE class_id = ?`, then bulk `INSERT`.

## API surface

The API is small and REST-shaped. Each route stays thin and calls into `services/`, which calls `repositories/`.

| Method | Path | Purpose | Success | Errors |
| --- | --- | --- | --- | --- |
| GET | `/api/classes?from=YYYY-MM-DD&to=YYYY-MM-DD` | Classes in range, with room, instructor, `enrolled_count` | 200 | 400 bad dates |
| GET | `/api/classes/{id}` | One class with `student_ids` (for the edit form) | 200 | 404 |
| POST | `/api/classes` | Create | 201 | 400, 409 |
| PUT | `/api/classes/{id}` | Full update | 200 | 400, 404, 409 |
| POST | `/api/classes/validate` | Dry-run conflict check (optional) | 200 `{conflicts: []}` | 400 |
| DELETE | `/api/classes/{id}` | Optional | 204 | 404 |
| GET | `/api/rooms`, `/api/instructors`, `/api/students` | Form dropdowns | 200 | — |

Suggested backend layout: `app/main.py` (app + error handlers), `app/routes/classes.py`, `app/services/conflicts.py`, `app/services/classes.py`, `app/repositories/*.py`, `app/schemas.py` (Pydantic), `db/schema.sql`, `db/seed.py`, `tests/`.

## Frontend plan

Keep state in the URL and server state in a query hook. With the date in the URL, refresh, back button and share links all work, which reviewers notice.

**Routes**

- `/` → redirect to `/schedule`
- `/schedule?date=2026-12-07` → week strip plus that day's class list
- `/schedule/new?date=...` and `/schedule/:id/edit` → form in a modal (desktop) or full screen (mobile), layered over the schedule

**Components**

- `ScheduleHeader`: title, "Add Class" button
- `WeekNav`: ‹ prev week, 7 day pills (day name + date, dot if the day has classes), next week ›, Today
- `ClassList` / `ClassCard`: course (bold), chapter (muted), time range, room, instructor, "12/30" enrolled. Clicking a card opens edit
- `ClassForm`: controlled inputs, `StudentMultiSelect` with search, capacity hint ("12 / 30 seats"), inline field errors
- `ConflictPanel`: groups 409 conflicts by type, with an icon per type and a link to each conflicting class
- Shared UI: `Button`, `Field`, `Spinner`, `EmptyState`, `ErrorBanner`

**Hooks:** `useWeekClasses(date)`, `useClass(id)`, `useReferenceData()`, `useSaveClass()` (mutation; invalidates the week query on success). Optionally a debounced `useConflictCheck(form)` that calls `/validate`.

**States to show:** skeleton cards while loading; "No classes on Tue, Dec 8" with an Add button; an error banner with Retry; a spinner on the Save button while saving; the conflict panel on 409; a toast on success.

**Design, phase 1 (functional):** design the screens from what they must do, not from looks:

1. Schedule, desktop: header + Add Class, week strip, selected day's cards (or 7 columns)
2. Schedule, mobile: scrollable week strip, stacked cards, floating Add button
3. Class form: create and edit, with field errors and capacity hint
4. Form showing a 409: conflict panel grouped by type (room, instructor, student, capacity)
5. States: loading skeletons, empty day, API error with Retry, saving

Agree on these mockups before building the UI. Then build with CSS Modules or Tailwind and a `tokens.css` file (colors, 4/8 px spacing scale, radius, type scale, shadows), with one breakpoint at about 768 px. Components read only tokens, never raw hex values or pixel sizes.

**Design, phase 2 (match the real designs):** compare each screen against the real designs, update the tokens first, then adjust component layout where structure differs. Keep a short "design deltas" list so changes stay traceable.

## Seed data and demo conflict scenarios

Seed relative to the current week (Monday = `date.today()` minus its weekday), so the app never opens on an empty page. Make the seed script idempotent: truncate, then insert.

**Entities:** 4 rooms (A101 cap 30, B204 cap 12, Lab 3 cap 8, Auditorium cap 100), 4 instructors (Dr. Patel, Mr. Okafor, Ms. Lin, Prof. García), 14 students, and 8 classes spread over Mon–Wed, with 3–10 students each.

**Scenarios to put in the README as a demo script.** Each one should be reproducible from the UI in under 30 seconds.

| # | Setup in seed | Attempt | Expected |
| --- | --- | --- | --- |
| 1 | Algebra I, Mon 10:00–11:30, B204, Dr. Patel | New class in B204, Mon 11:00–12:30, Mr. Okafor | 409: room |
| 2 | Same as #1 | New class in B204, Mon 11:30–12:30 | 201: adjacent is allowed |
| 3 | Chemistry, Tue 09:00–10:30, Ms. Lin, students Ava + Ben | New class Tue 10:00–11:00, Ms. Lin, A101, students Ava + Ben | 409 with 3 conflicts: instructor + 2 students |
| 4 | Lab 3 has capacity 8 | New class in Lab 3 with 10 students | 409: capacity (10 > 8) |
| 5 | Biology, Wed 13:00–14:00 | Edit Biology and change only the chapter | 200: no self-conflict |
| 6 | Physics, Wed 14:00–15:00, A101 | Edit Physics, move it to B204 (cap 12) with 15 students | 409: capacity on edit |

Scenario 3 is your strongest demo moment because it shows several simultaneous conflicts. Consider a screenshot or short GIF of it in the README.

## Test plan

About 10 backend integration tests against a real database (a test DB or an in-memory SQLite) give the highest return for the time. Frontend tests are optional; skip them unless you have spare time.

1. Overlap: partial overlap → conflict (brief example 1)
2. Adjacent → no conflict (brief example 2)
3. Identical → conflict (brief example 3)
4. Containment (B inside A) → conflict
5. Instructor conflict in a different room
6. Student conflict names the right student and class
7. Capacity: equal passes, one over fails
8. Multiple conflicts returned together (scenario 3)
9. Edit excludes self; an edit that moves into a conflict fails
10. API: 400 when `end <= start`, 400 for an unknown room ID, 409 body matches the schema, and nothing is written after a 409

If you have time: a concurrency test with two threads saving overlapping classes, where exactly one succeeds. It directly proves the transaction design.

## Time-boxed build plan

The plan assumes 3 hours, built backend-first so the core is safe even if the UI runs short. Commit at the end of every block.

| Block | Time | Work | Done when |
| --- | --- | --- | --- |
| 0. Setup | 0:00–0:15 | Repo, `docker-compose.yml` (Postgres), FastAPI skeleton, Vite app, README stub with chosen assumptions | `GET /health` and the React page both load |
| 1. Data | 0:15–0:35 | `schema.sql`, seed script (relative dates, scenarios built in) | `psql` shows seeded rows for this week |
| 2. Engine | 0:35–1:15 | `conflicts.py`, POST/PUT with transaction, error envelope, tests 1–10 | Tests green; scenarios 1–6 behave correctly via curl |
| 3. Read API | 1:15–1:25 | GET classes (range, with `enrolled_count`), GET one, reference lists | JSON matches what the UI needs |
| 4. Schedule view | 1:25–2:05 | Tokens, `WeekNav`, `ClassCard`, URL date, loading/empty/error | Navigate weeks and see seeded cards |
| 5. Form | 2:05–2:40 | Create/edit form, client validation, `ConflictPanel` for 409, refresh on save | All 6 demo scenarios work in the browser |
| 6. Polish | 2:40–2:50 | Mobile layout pass, spacing, focus states | 375 px looks deliberate |
| 7. Write-up | 2:50–3:00 | README: run steps, decisions, demo script, screenshots, what's next | Fresh clone works from the README |

**Cut lines if you fall behind** (cut from the top first):

1. `/validate` live checks and DELETE
2. 7-column desktop week view; keep the single-day list
3. `EXCLUDE` constraints; keep row locks only and mention the constraints in the README
4. Student search in the multi-select; a plain checkbox list is fine

**Never cut:** conflict correctness, the 409 shape, tests for the brief's 3 examples, seed scenarios, README.

**If you finish early** (in order): `/validate` with live conflicts in the form → concurrency test → "next free slot" suggestion (find the first 30-minute gap where room and instructor are both free) → drag-and-drop.

## Submission checklist and README outline

The README is the one thing every reviewer reads, so it should answer "how do I run it" and "why is it built this way" within 2 minutes.

**README outline**

1. One-paragraph overview and a screenshot
2. Quick start: `docker compose up -d db` → `make seed` → `make api` → `make web` (or the equivalent commands), with versions (Python 3.12, Node 20)
3. Demo script: the 6 scenarios table
4. Architecture: folder tree, request flow (route → service → repository → DB)
5. Conflict detection: the overlap rule, the query, the transaction and locking choice
6. Decisions and assumptions: copy the gaps table above, edited to what you actually did
7. What I'd do next: time zones, recurrence, auth, full exclusion constraints for students, pagination, E2E tests
8. AI usage note (optional, one line): the brief encourages AI tools, and being open about it reads well

**Before you hit submit**

- [ ] Delete the DB volume, clone fresh, follow the README exactly
- [ ] All 6 demo scenarios pass in the browser
- [ ] No secrets, `.env` committed only as `.env.example`
- [ ] Lint and format pass (ruff/black, eslint/prettier)
- [ ] Git history shows meaningful commits, not one giant commit
- [ ] Screenshots at desktop and mobile widths are in the README
