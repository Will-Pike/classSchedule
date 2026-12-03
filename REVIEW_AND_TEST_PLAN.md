# Class Schedule Manager — Code Review & Test Plan

Written 2026-12-02 for a later session to carry out. Each step says what to run, what to check, and what to record. The plan was written after reading every backend file, the main frontend files, the README and `Class Schedule Manager — Success Criteria & Build Plan.md`. Items marked **H-n** are suspected problems spotted while planning. None has been run yet. Confirm or reject each one.

---

## 0. Ground rules for the executing session

- **Branch:** work on `review/tests`, made from `main`. Don't commit to `main` and don't push unless the user asks.
- **Don't change app code** under `backend/app`, `backend/db` or `frontend/src` unless the user approves. This is a review: find problems, prove them with tests and report them. Fixes come later, once the user agrees.
- **Prove each bug with a test.** Write the test so it asserts the *correct* behaviour, and mark it `@pytest.mark.xfail(strict=True, reason="H-n: ...")` (Playwright: `test.fail()`). The suite stays green, and each xfail shows a known bug that will flip to pass once it's fixed.
- **Never point tests at the dev database.** Backend tests use `schedule_test` (handled by conftest). E2E uses its own `schedule_e2e` database (see §2.3).
- **Platform:** Windows, no `make`. Use the plain commands in the README's "Without make" section. Python is `backend/.venv/Scripts/python`.
- **Output:** write findings to `docs/review/FINDINGS.md` using the template in §8. Write new tests to the files named in each section.

---

## 1. What this app is (for orientation)

- **Backend:** FastAPI + psycopg 3 (raw SQL) + PostgreSQL 16 (docker compose). The layers are `routes/` → `services/` → `repositories/`. The conflict engine is `app/services/conflicts.py` plus the single `UNION ALL` query in `app/repositories/conflicts.py`. Writes in `app/services/classes.py` lock rows in the order class → room → instructor → students (by id), then detect conflicts, then write, all in one transaction. The schema has `EXCLUDE` constraints on room and instructor (`tsrange`, half-open) as a safety net.
- **Error envelope:** `{error, message}`, plus `fields` on a 400 and `conflicts` on a 409. A 500 returns a generic message.
- **Frontend:** React 19 + Vite + React Router + TanStack Query. The routes are `/schedule?date=`, `/schedule/new` and `/schedule/:id/edit`; the form opens in a modal over the schedule. A debounced live check calls `POST /api/classes/validate`. A 409 on save is shown in `ConflictPanel`.
- **Existing tests:** 45 backend integration tests (`backend/tests/`) covering the overlap rules, all 4 conflict types, edits, validate, the 400/404/409/500 shapes, the seed scenarios, and one concurrency test (8 threads, shared student). There are **no frontend or E2E tests**.

---

## 2. Setup and baseline

### 2.1 Environment

```powershell
docker compose up -d --wait db
python -m venv backend/.venv            # skip if it exists
backend/.venv/Scripts/python -m pip install -r backend/requirements-dev.txt
cd frontend; npm ci; cd ..
```

If `schedule_test` doesn't exist (the init script only runs when the volume is first created), create it:
`docker compose exec db psql -U schedule -c "CREATE DATABASE schedule_test OWNER schedule;"`

### 2.2 Baseline: record the results before changing anything

| Check | Command | Expect |
| --- | --- | --- |
| Backend tests | `cd backend; .venv/Scripts/python -m pytest -q` | 45 passed |
| Ruff | `.venv/Scripts/python -m ruff check . ; .venv/Scripts/python -m ruff format --check .` | clean |
| ESLint / Prettier / tsc | `cd frontend; npm run lint; npm run format:check; npm run typecheck` | clean |
| Production build | `npm run build` | succeeds |
| Dependency audit | `npm audit --omit=dev`; `pip list --outdated` (for information only) | note any high or critical findings |

If the baseline fails, stop and report that first.

### 2.3 Running the app for UI tests (separate database)

```powershell
docker compose exec db psql -U schedule -c "CREATE DATABASE schedule_e2e OWNER schedule;"
$env:DATABASE_URL = "postgresql://schedule:schedule@localhost:5432/schedule_e2e"
cd backend; .venv/Scripts/python -m db.seed          # re-run before each E2E run
.venv/Scripts/python -m uvicorn app.main:app --port 8000   # run in the background
cd ../frontend; npm run dev                                # run in the background, :5173
```

The seed is relative to **today's week** (Monday = today − weekday). E2E tests must compute dates the same way. Never hard-code dates. When today is a Saturday or Sunday, the seed adds a "Study Hall" class today.

---

## 3. Static code review checklist

Read the code with these questions in mind. Record each answer in FINDINGS (OK, or a finding).

### 3.1 Conflict engine and SQL (`repositories/conflicts.py`, `services/conflicts.py`)
- [ ] Is the overlap predicate `c.start_at < e AND c.end_at > s` half-open in all 3 branches?
- [ ] Is `exclude_id` applied in every branch, including student? (It is not needed in capacity.)
- [ ] Capacity: is `cardinality(ids) > capacity` correct for an empty array? (`cardinality('{}')` = 0.)
- [ ] The student branch returns one row per (student, class). Is that the intended behaviour for a student who clashes with two classes? (It is tested.)
- [ ] Ordering: `ORDER BY ord, resource_name, start_at` is stable, so the UI order is deterministic.
- [ ] Run `EXPLAIN ANALYZE` on the detection query and the week-list query with about 10k classes: are the indexes used? (Optional; this checks the "efficient enough for production" claim.)

### 3.2 Transactions and locking (`services/classes.py`, `repositories/reference.py`)
- [ ] Is the lock order the same on every write path? (create: room → instructor → students; update: class → room → instructor → students.)
- [ ] Update locks the **new** room and instructor, not the old ones. Is that enough? (Moving away from a resource can't create a conflict, so it should be. Confirm.)
- [ ] `validate_class` does no locking, which is expected for a dry run. Confirm that it can't write anything.
- [ ] `_constraint_guard` maps only `ExclusionViolation`. What about `CheckViolation`, `ForeignKeyViolation` (a class deleted mid-flight), `DeadlockDetected` and `SerializationFailure`? Each of these would currently be a 500.
- [ ] `delete_class` vs a concurrent `update_class` on the same class: `delete` doesn't lock first, but the `DELETE` row lock serializes the two. Confirm that update then returns 404, not 500.

### 3.3 Input validation and error handling (`schemas.py`, `errors.py`, `routes/`)
- [ ] **H-1:** IDs are unbounded Python ints. `room_id`, `instructor_id`, `student_ids[*]`, the path `class_id` and the `exclude_id` query parameter can be larger than Postgres `INT` (2147483647), which probably raises `NumericValueOutOfRange` → **500** instead of 400/404.
- [ ] **H-2:** A NUL byte (`\u0000`) in `course_name` or `chapter` probably makes psycopg raise `DataError` → **500**.
- [ ] **H-3:** `GET /api/classes?from=9999-12-31&to=9999-12-31` runs `end + timedelta(days=1)` → `OverflowError` → probably a **500**.
- [ ] Does the 62-day range cap have an off-by-one? `(end-start).days > 62` allows 63 calendar days inclusive. Decide whether that matches the README's wording ("range capped at 62 days").
- [ ] Datetime parsing: what does Pydantic do with a date only (`"2027-03-01"`), with seconds or microseconds, with a `Z` or `+00:00` suffix (should be 400 "Use local time…"), and with a Unix timestamp number (it becomes tz-aware, so 400)?
- [ ] Is a `start_at` with seconds (`10:00:30`) accepted, and does the UI's `timePart()` still display it correctly?
- [ ] A wrong method (e.g. `PATCH /api/classes/1`) should return 405 with the envelope `{error:"http_error"}`. An unknown path should return 404 `not_found`.
- [ ] A body that isn't JSON or isn't an object (`[]`, `"x"`, an empty body) should return a 400 envelope, never a 500 or 422.
- [ ] Does the 500 handler log the stack trace while returning only the generic message? (Tested; read it again.)
- [ ] Database unavailable: the pool opens without waiting, so requests probably block for psycopg_pool's default 30 s timeout and then return 500. Record the behaviour and how long it takes.

### 3.4 Frontend logic (`formModel.ts`, `dates.ts`, `hooks.ts`, `ClassForm.tsx`, `ConflictPanel.tsx`)
- [ ] **H-4:** A 409 with `conflicts: []` (what `_constraint_guard` returns when the `EXCLUDE` safety net fires) leaves `savedConflicts = []`. `ConflictPanel` then returns `null`, and `otherError` leaves out conflicts, so **a failed save shows no message at all**.
- [ ] **H-5:** There is no React error boundary. Any error during render makes the page blank.
- [ ] **H-6:** `?date=9999-12-31` followed by "Next week" makes `addDays` produce `"10000-01-0x"`. `parseISODate` rejects it, and the non-null assertion `parseISODate(date)!` then probably throws → blank page (made worse by H-5).
- [ ] **H-7:** `/schedule/abc/edit` → `Number('abc')` = NaN → `GET /api/classes/NaN` → 400 → "Couldn't load the form. Some fields are invalid." with a Retry button that can never succeed. The expected message is "This class no longer exists" or "not found".
- [ ] **H-8:** The API is down while Vite is up. The Vite proxy probably answers with a 500 and no JSON body, so the UI shows "Request failed (500)." instead of the network message in `client.ts`. Check what the user actually sees.
- [ ] **H-9:** The modal has no focus trap. Tab can probably move focus to the schedule behind the dialog, even though `aria-modal="true"`.
- [ ] **H-10:** Clicking the backdrop or pressing Escape closes the form without warning and loses whatever was typed. This is a UX finding; decide its severity.
- [ ] **H-11:** While a delete is running, Save is still enabled, and the other way round. Decide whether that matters.
- [ ] **H-12:** Closing the modal while a save is in flight: TanStack doesn't run `mutate`'s per-call `onSuccess` after unmount, so no toast and no navigation, although the list still refreshes. Confirm this and decide whether it matters.
- [ ] `fromServerFields`: server keys that the form doesn't have (e.g. `body`) are dropped silently. Only the generic banner "Some fields are invalid." shows.
- [ ] The live check ignores errors from `/validate` (400 or 404). Is that acceptable? (An edit of a class that was deleted elsewhere shows nothing until Save is pressed.)
- [ ] `parseISODate` with years 0000–0099: the JS `new Date(y,…)` two-digit-year quirk maps them to 19xx. The round-trip check should reject them, so the page falls back to today. Verify.
- [ ] Client and server rules match: required course, `end > start`, same day (the UI has a single date field, so it holds by construction), course ≤ 200 and chapter ≤ 200 characters (**the UI has no `maxLength`**, so it relies on the server's 400).

### 3.5 Security and hygiene
- [ ] All SQL is parameterised. The only `str.format` is in `_SELECT_CLASSES`, with constant `where` clauses. Confirm nothing user-controlled reaches it.
- [ ] React escapes everything that's rendered (no `dangerouslySetInnerHTML`). Check whether course names with `<script>` or long unbroken strings break the layout.
- [ ] No secrets are committed; `.env` is git-ignored. CORS is not enabled (same origin through the proxy). Auth is out of scope by design.

### 3.6 Docs vs behaviour
- [ ] Every claim in the README's API table, error-envelope section, demo script and "Decisions" table matches what actually happens (the E2E run in §5 covers the demo script).
- [ ] The README says "45 integration tests". Update the count if tests are added; note it in FINDINGS rather than editing the README without asking.

---

## 4. Backend test additions (pytest)

Add these in new files so the existing ones stay readable. Reuse the fixtures in `conftest.py` (`client`, `ref`, `payload`, `create`, `conn`, `at`, `DAY`).

### 4.1 `backend/tests/test_error_handling.py`

| ID | Case | Expected |
| --- | --- | --- |
| E-1 | `room_id = 2**31` on POST | 400 `validation_error` with `fields.room_id` (**H-1**) |
| E-2 | `student_ids = [2**31]` | 400 (**H-1**) |
| E-3 | `GET/PUT/DELETE /api/classes/2147483648` | 404 (or 400), not 500 (**H-1**) |
| E-4 | `POST /validate?exclude_id=2147483648` | 404 or 400 (**H-1**) |
| E-5 | `course_name = "A\u0000B"` | 400 (**H-2**) |
| E-6 | `GET /api/classes?from=9999-12-31&to=9999-12-31` | 400 or 200 `[]`, not 500 (**H-3**) |
| E-7 | Range exactly 62 days and exactly 63 days | Pins down the boundary (see the §3.3 off-by-one question) |
| E-8 | `start_at` with `Z`, with `+02:00`, and as a Unix timestamp number | 400 `fields.start_at` |
| E-9 | `start_at` as a date only (`"2027-03-01"`) | Record the actual behaviour; it should be 400 or clearly documented |
| E-10 | Body `[]`, `"x"`, empty, `Content-Type: text/plain` | 400 envelope |
| E-11 | `PATCH /api/classes/1`; `GET /api/nope` | 405 `http_error`; 404 `not_found` |
| E-12 | `course_name` of 201 characters; `chapter` of 201 characters; `course_name` of only spaces | 400 with the right field key |
| E-13 | `student_ids` containing 0 or negative numbers | 400 "Unknown student id(s)" |
| E-14 | `PUT` on a class that has been deleted | 404, and nothing is written |
| E-15 | `POST /validate` with an unknown room | 400 (same rules as a save) |
| E-16 | Every non-2xx above has exactly the keys `error`, `message` (+ `fields` / `conflicts`), and the response never contains "Traceback", "psycopg" or SQL text | parametrised check across the cases |

### 4.2 `backend/tests/test_conflict_edges.py`: extra schedule-conflict cases

| ID | Case | Expected |
| --- | --- | --- |
| C-1 | Overlap by one minute at each end (10:00–11:00 vs 10:59–12:00, and 09:00–10:01) | conflict |
| C-2 | Adjacent on the other side (new 09:00–10:00 vs existing 10:00–11:00) | no conflict |
| C-3 | Same time, same room, **different day** | no conflict (exists for room; add it for instructor and student) |
| C-4 | Times with seconds: existing 10:00:00–11:00:00, new 11:00:00–12:00:00 and 10:59:59–12:00 | none / conflict |
| C-5 | Student conflict when the student is in a **different room with a different instructor** | only a `student` conflict |
| C-6 | Several students clash with the same class | one entry per student, sorted by name |
| C-7 | The candidate overlaps 3 existing classes in the same room | 3 `room` entries |
| C-8 | Capacity on an edit that only **adds students** (no room change) | `capacity` conflict |
| C-9 | Edit that reduces students to exactly the capacity | 200 |
| C-10 | Edit swaps the time with an adjacent class (A 10–11, B 11–12; move A to 11–12) | room conflict with B |
| C-11 | Edit moves a class onto a slot it *used to* occupy partly (10–11 → 10:30–11:30, no other class) | 200 (no self-conflict while shifting) |
| C-12 | `validate` with `exclude_id` pointing at a *different* class than the one that overlaps | still reports the overlap |
| C-13 | Delete a class, then create one in its slot | 201 (the freed slot is usable; the enrollments cascade) |
| C-14 | A student who is in the class being edited and in another overlapping class | reported once (only the other class) |
| C-15 | The 409 `message` count matches `len(conflicts)` | always |
| C-16 | Raw `INSERT` that bypasses the API: instructor double-booking → `ExclusionViolation`; adjacent raw insert → OK | DB safety net for the instructor (the existing test covers the room only) |
| C-17 | Raw `INSERT` with `end_at <= start_at`, or across midnight | `CheckViolation` |
| C-18 | **H-4 backend side:** force `_constraint_guard` (monkeypatch `find_conflicts` to return `[]`, then create an overlapping room booking) | 409 with `conflicts: []` and a clear `message`. This proves the payload the UI must handle |

### 4.3 `backend/tests/test_concurrency_more.py`

Follow the barrier and thread pattern in `test_concurrency.py`. Run each test 3 times (`pytest --count` isn't installed, so loop inside the test or run pytest 3 times) because races are not deterministic.

| ID | Case | Expected |
| --- | --- | --- |
| R-1 | 8 creates in the **same room**, same time, different instructors and students | exactly 1 created, 7 × 409, and **no 500** (the locks serialize them before the `EXCLUDE` check) |
| R-2 | 8 creates with the **same instructor**, different rooms | exactly 1 created |
| R-3 | 2 concurrent **updates** of different classes moving into the same slot and room | exactly 1 succeeds |
| R-4 | Concurrent update and delete of the same class | update returns 200 or 404, delete returns 204 or 404, never a 500, and the final state is consistent |
| R-5 | Deadlock probe: tx A (room R1, students [1,2]) and tx B (room R2, students [2,1]), plus a mix of creates and updates sharing a room and students in opposite orders, 50 iterations | no `DeadlockDetected` and no 500 |
| R-6 | Saves that share nothing run in parallel (time them: 8 disjoint saves should not take 8× longer) | evidence for the "saves that share nothing never block" claim (soft assertion; just record the timing) |

### 4.4 Optional: unit tests for the frontend logic (Vitest)

Only if the user agrees to add a dev dependency (`vitest`). Put the tests in `frontend/src/**/*.test.ts`.

- `dates.ts`: `parseISODate` (invalid days such as `2026-02-30`, years 0000–0099, year 10000), `startOfWeek` (Sunday → previous Monday), `addDays` across months, years and DST changes, `weekDays`, `formatTimeRange`.
- `formModel.ts`: `validate` (empty, whitespace course, end == start, end < start), `toInput` (trims, sorts students, returns null when invalid), `fromServerFields` (maps `start_at`→`start`, `end_at`→`end`, keeps unknown keys), `capacityInfo` (equal = not over, one over = over).

---

## 5. UI / E2E tests (Playwright)

### 5.1 Tooling decision

The README says an earlier Playwright script was deliberately not committed. **Ask the user** whether to commit E2E tests. The default plan: add `@playwright/test` as a frontend dev dependency, write the specs in `frontend/e2e/`, and add a `playwright.config.ts` with `baseURL: http://localhost:5173` and two projects, **desktop 1440×900** and **mobile 375×812**. If the user says no, keep the same specs in the scratchpad and report only the results.

```powershell
cd frontend; npm i -D @playwright/test; npx playwright install chromium
npx playwright test            # app and API already running per §2.3
```

Helpers: compute `monday = today − ((today.getDay()+6)%7)` and `TUE = monday+1`, and so on. Reseed `schedule_e2e` before each spec file (`beforeAll` runs `python -m db.seed` with the e2e `DATABASE_URL`), so every spec starts from the known seed. Accept a `page.on('dialog')` for the delete confirmation. Fail every test on any `console.error` or `pageerror`.

Prefer selectors by role and label (`getByRole('button', {name: 'Add Class'})`, `getByLabel('Room')`). They also check the accessibility.

### 5.2 `schedule.spec.ts`: the schedule view

| ID | Steps | Expected |
| --- | --- | --- |
| U-1 | Go to `/` | redirects to `/schedule`; today is selected; the week range label is correct |
| U-2 | `/schedule?date=<MON>` | 3 cards (English Literature, Algebra I, World History) in start-time order; each card shows the time, course, chapter, room, instructor and enrolled/capacity |
| U-3 | Click Tue in the week strip | URL `?date=<TUE>`; Tue's 3 cards |
| U-4 | Prev week, Next week, Today | URL and strip update; Today is disabled when today is selected |
| U-5 | Browser Back and Forward after U-3 and U-4 | the previous dates come back |
| U-6 | Reload on `?date=<WED>` | Wed is still selected |
| U-7 | Weekend day (or the next week) | empty state "No classes on …" with an Add button |
| U-8 | Dots show on days with classes (Mon–Fri of the seed week) | dot on each day that has classes |
| U-9 | `?date=garbage`, `?date=2026-02-30`, `?date=0001-01-01` | falls back to today; no crash |
| U-10 | `?date=9999-12-31`, then click Next week | page does not go blank (**H-5/H-6**) |
| U-11 | Loading state: delay `/api/classes` with `page.route` | skeleton visible, then cards |
| U-12 | Error state: `page.route('/api/classes*')` → 500 envelope | banner "Couldn't load classes. Something went wrong…" with Retry; Retry works once the route is removed |
| U-13 | API process stopped (or route abort) | the message the user sees (**H-8**) |
| U-14 | Physics card (13/30) vs a card where enrolled == capacity | the "full" styling only appears when enrolled ≥ capacity |
| U-15 | Course name `<img src=x onerror=alert(1)>` created through the API | rendered as text; no dialog fires |
| U-16 | 120-character course name with no spaces | the card doesn't overflow horizontally at 375 px |

### 5.3 `classForm.spec.ts`: the form, validation and errors

| ID | Steps | Expected |
| --- | --- | --- |
| F-1 | Add Class (desktop button); the FAB on mobile | modal (desktop) or full screen (mobile); focus on the Course field; date = the selected date; 09:00–10:00 |
| F-2 | Click a card | edit form prefilled (all fields and students ticked); a Delete button is shown |
| F-3 | Submit empty | errors on Course, Room and Instructor; focus moves to Course; no request sent (check with `page.waitForRequest` + timeout) |
| F-4 | End == start, and end < start | "End time must be after start time." |
| F-5 | Course of 201 characters | the server's 400 shows on the Course field (no client `maxLength`) |
| F-6 | Pick Lab 3 (8), tick 9 students | the hint shows "9 / 8 seats in Lab 3" and a warning "…remove 1." |
| F-7 | Student search: type "ch", then something that matches nothing | the list filters; "No students match …"; Clear (n) resets |
| F-8 | Save: slow the POST with `page.route` | button shows "Saving…" and is disabled; pressing Enter again does not submit twice (count requests) |
| F-9 | Successful create | toast "Class added"; modal closes; the view moves to the class's date; the new card appears |
| F-10 | Successful edit | toast "Class updated"; the card shows the change |
| F-11 | Delete → cancel the confirm dialog | nothing happens |
| F-12 | Delete → accept the confirm dialog | toast "Class deleted"; the card is gone |
| F-13 | Escape, the × button, the backdrop | each closes the form and returns to `/schedule?date=`; focus returns to the opener (**H-10**: record that typed data is lost) |
| F-14 | Tab through the open dialog 30 times | focus never leaves the dialog (**H-9**) |
| F-15 | `/schedule/999999/edit` | "This class no longer exists." with no Retry |
| F-16 | `/schedule/abc/edit` | a sensible not-found message (**H-7**) |
| F-17 | Open the edit form for class X, delete X through the API, then Save | banner "Class X was not found."; the form keeps its input |
| F-18 | Mock the save to return 500 | generic banner; input kept |
| F-19 | Mock the save to return 409 with `conflicts: []` and a message | **some** visible error (**H-4**) |
| F-20 | Mock the save to return 400 with `fields: {body: "x"}` | the banner "Some fields are invalid." is visible |
| F-21 | Reference data fails (`/api/rooms` → 500) | "Couldn't load the form…" with Retry; Retry recovers |
| F-22 | Slow save, press Escape during the save | record what happens: no toast, list refreshed? (**H-12**) |

### 5.4 `conflicts.spec.ts`: schedule conflicts in the UI (the core)

The README demo scenarios first, each at **both** viewports:

| ID | Steps | Expected |
| --- | --- | --- |
| S-1 | Add: Mon 11:00–12:30, B204, Mr. Okafor | the live check shows "1 conflict with this time" → Save → `role=alert` "Not saved: 1 conflict"; Room group: "B204 is already booked for Algebra I, 10:00–11:30."; **every input is unchanged** |
| S-2 | In the same form, change Start to 11:30 | the panel switches back to the live check, which shows no conflict; Save → 201; the card appears next to Algebra I |
| S-3 | Add: Tue 10:00–11:00, A101, Ms. Lin, Ava Chen + Ben Carter | the live panel shows 3 conflicts *before* Save; after Save: Instructor (1) and Students (2) groups; the "Open Chemistry" link appears **once** |
| S-4 | Add: Tue 15:00–16:00, Lab 3, Prof. García, 10 students | warning while picking; the 409 capacity message is "Lab 3 holds 8; 10 students are enrolled (2 over)." |
| S-5 | Edit Biology, change only the chapter | saves; no conflict panel at any point |
| S-6 | Edit Physics, change the room to B204 | 409 capacity "B204 holds 12; 13 students are enrolled (1 over)."; the panel has no link to Physics itself |

Further conflict cases in the UI:

| ID | Steps | Expected |
| --- | --- | --- |
| S-7 | All four types at once: Mon 10:00–11:00, B204, Dr. Patel, 13 students incl. Chloe Nguyen | Room, Instructor, Students and Capacity groups in that order; the heading count matches the number of rows |
| S-8 | Click "Open Chemistry" in the conflict panel | Chemistry's edit form opens, prefilled; the URL date is Chemistry's day; Close returns to that day |
| S-9 | Live check debounce: type quickly in the time fields | at most about one `/validate` request per settled change (count requests); "Checking for conflicts…" spinner shown while it runs |
| S-10 | Live check while the form is invalid (no room selected) | no `/validate` call |
| S-11 | After a 409, edit any field | the saved-conflict panel is replaced by the live panel (`role=status`) |
| S-12 | Edit a class and set the time so it overlaps *only itself* (shift by 15 min) | no conflict (exclude_id is passed) |
| S-13 | Two tabs: tab A and tab B both open Add for the same free slot and room; save A, then save B | B gets a 409 room conflict listing A's new class (this is the "stale form" race from the user's side) |
| S-14 | Adjacent boundary in the UI: Mon 09:45–10:00 in B204 (Algebra starts at 10:00) | saves |
| S-15 | Keyboard only: build S-3 using only Tab, Space and Enter | the conflicts are announced (`role=alert`); everything can be reached |

### 5.5 Visual and responsive checks

- [ ] Screenshot each of these at 1440 and 375: schedule, empty day, form, S-3 conflict, S-4 capacity, error banner. Save them in `docs/review/screenshots/` and compare them with `docs/screenshots/`.
- [ ] At 375 px: no horizontal scroll (`document.documentElement.scrollWidth <= 375`); the FAB doesn't cover the last card's content; the week strip is usable.
- [ ] Zoom to 200% at 1440 (WCAG reflow): the content stays usable.
- [ ] Optional: run `@axe-core/playwright` on the schedule, the form and the conflict state. Report serious and critical issues only.

---

## 6. Exploratory pass (time-boxed to 30 min)

Run these by hand (or with ad-hoc Playwright) and write down anything surprising:

- Times close to midnight (23:00–23:59), and 00:00 starts.
- A form left open across a week change; changing the Date field to another week, then saving (the view should move to that date).
- Many quick saves and deletes in a row; check that the list and the dots stay in sync.
- Edit a class while a second tab deletes it, then use the conflict link in tab 1 that points to the deleted class.
- Slow 3G throttling: do the skeletons, spinners and disabled states hold up?

---

## 7. Order of work and time budget

| Step | Work | Est. |
| --- | --- | --- |
| 1 | §2 setup and baseline | 15 min |
| 2 | §3 static review; write the findings as you go | 45 min |
| 3 | §4.1 error-handling tests | 30 min |
| 4 | §4.2 conflict edge tests | 30 min |
| 5 | §4.3 concurrency tests | 30 min |
| 6 | §5 E2E: ask about tooling, then S-1…S-6 first, then F, U and the rest of S | 90 min |
| 7 | §5.5 visual checks, then §6 exploratory | 30 min |
| 8 | Write up FINDINGS and the summary for the user; commit on the branch | 20 min |

If time runs short, cut from the bottom of each table, but **always** finish S-1…S-6, E-1…E-6, R-1, R-4 and H-4.

---

## 8. Findings template (`docs/review/FINDINGS.md`)

```markdown
# Review findings — <date>

## Summary
Baseline: <pass/fail counts>. New tests: <n> (<n> xfail = confirmed bugs). E2E: <n> pass / <n> fail.

## Findings (most severe first)
### F-01 <short title>   [severity: high | medium | low | nit]   [area: engine | API | UI | a11y | docs]
- **Where:** backend/app/... (path and line)
- **Repro:** exact request or UI steps
- **Actual / Expected:**
- **Proof:** test id (e.g. E-1, `test_error_handling.py::test_big_room_id`), screenshot
- **Suggested fix:** one or two lines (not applied)

## Hypotheses rejected
H-n: why it isn't a problem.

## Checklist results
§3 items: OK / finding id.
```

Severity guide: **high** means a wrong conflict result, data written despite a conflict, a 500 that a user can trigger, or a blank page. **Medium** means an error the user can't see or a misleading message, or an a11y blocker. **Low** means UX friction or an inconsistency between the docs and the code. **Nit** means style.

---

## 9. Done when

- [ ] The baseline is recorded, and the §4 and §5 tests exist and run with one command each (`pytest`; `npx playwright test`).
- [ ] Every H-1…H-12 is marked confirmed (with an xfail test or a screenshot) or rejected (with the reason).
- [ ] S-1…S-6 pass at both viewports.
- [ ] `docs/review/FINDINGS.md` is written; the work is committed on `review/tests` (not pushed); the user has a short summary with the top findings and the fixes you propose, waiting for their go-ahead.
