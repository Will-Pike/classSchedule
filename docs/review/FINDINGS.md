# Review findings — 2026-12-02

Carried out from `REVIEW_AND_TEST_PLAN.md` on branch `review/tests`. No app code was changed (`backend/app`, `backend/db`, `frontend/src` are untouched apart from two new `*.test.ts` files).

## Summary

**Baseline (before any change):** backend 45 passed · ruff check and format clean · ESLint, Prettier and `tsc` clean · `npm run build` OK · `npm audit --omit=dev`: 0 vulnerabilities.

**New tests**

| Suite | Command | Result |
| --- | --- | --- |
| Backend (pytest) | `cd backend; .venv/Scripts/python -m pytest` | **125 tests: 120 passed, 5 xfailed** (80 new: 47 error handling, 27 conflict edges, 6 concurrency) |
| Frontend unit (Vitest) | `cd frontend; npm test` | **43 passed** (`dates.ts`, `formModel.ts`) |
| E2E (Playwright, 1440×900 and 375×812) | `cd frontend; npm run e2e` | **136 tests: 116 passed, 15 expected failures (known bugs), 5 skipped** (viewport-specific) |

Each confirmed bug has a test that asserts the *correct* behaviour and is marked `xfail(strict=True)` (pytest) or `test.fail()` (Playwright). The suites stay green, and each of those tests will flip to an unexpected pass once its bug is fixed. I checked that every expected failure fails at the assertion that describes the bug, not earlier.

**Headline:** the conflict engine held up under every test I wrote. All boundary, edit, capacity and multi-conflict cases pass. The races (same room, same instructor, two updates into one slot, update vs delete, and a 50-round deadlock probe) produce no double booking, no deadlock and no 500. The problems are around the engine: three API inputs that cause a 500, and several UI paths where the user sees the wrong thing or nothing. The worst is **delete** (F-04): about 60% of the time the form stays open saying "This class no longer exists."

**Run notes:** E2E starts its own API on the `schedule_e2e` database and refuses to reuse a running server, so it can't touch the dev DB. One full run had a single failure: the Postgres container was restarted externally mid-run (`database system was shut down at 04:18:56`), and the test passed on rerun. In Git Bash, Vitest sometimes fails with "failed to find the current suite" (a Windows path-casing quirk of that shell); `npm test` from PowerShell is reliable.

---

## Findings (most severe first)

Severity follows the plan's guide: **high** = a 500 a user can trigger, a blank page or a wrong conflict result; **medium** = an error the user can't see, a misleading message, or an a11y blocker; **low** = UX friction or docs drift; **nit** = style.

### F-01 Student id above INT range returns 500   [severity: high]   [area: API]   (H-1, narrower than hypothesised)
- **Where:** `backend/app/repositories/reference.py:47` (`ANY(%s::int[])`), also `repositories/conflicts.py:44,53`.
- **Repro:** `POST /api/classes` (or `/validate`) with `"student_ids": [2147483648]`.
- **Actual / Expected:** 500 `internal_error` (psycopg `NumericValueOutOfRange`). Expected 400 `fields.student_ids`.
- **Not affected:** `room_id`, `instructor_id`, the path `class_id` and `exclude_id`. They are compared as `int8`/`numeric` without a cast, so even 2**70 gives a clean 400/404 (E-1, E-1b, E-3, E-4 pass).
- **Proof:** `test_error_handling.py::test_e2_*`, `test_e2b_*` (xfail).
- **Suggested fix:** bound ids in the schema, e.g. `Annotated[int, Field(ge=1, le=2**31-1)]` for every id, `student_ids` items and the `exclude_id` query parameter.

### F-02 NUL byte in course or chapter returns 500   [severity: high]   [area: API]   (H-2)
- **Where:** `backend/app/schemas.py:17-18`; the error is raised by psycopg on `INSERT`.
- **Repro:** `POST /api/classes` with `"course_name": "A\u0000B"`.
- **Actual / Expected:** 500 (`DataError: PostgreSQL text fields cannot contain NUL`). Expected 400 on the field. Nothing is written (E-5b).
- **Proof:** `test_e5_nul_byte_in_text_is_a_400[course_name|chapter]` (xfail).
- **Suggested fix:** a Pydantic validator (or `pattern=r"^[^\x00]*$"`) on both text fields.

### F-03 Listing the last representable date returns 500   [severity: high]   [area: API]   (H-3)
- **Where:** `backend/app/services/classes.py:43` (`end + timedelta(days=1)`).
- **Repro:** `GET /api/classes?from=9999-12-31&to=9999-12-31`.
- **Actual / Expected:** 500 (`OverflowError`). Expected 400 (or 200 `[]`).
- **Proof:** `test_e6_list_on_the_last_representable_date_is_not_a_500` (xfail).
- **Suggested fix:** check `end < date.max` (400), or build the bound as `datetime.combine(end, time.max)` with `<=`.

> F-01 to F-03 are "high" by the guide (user-triggerable 500s), but only a direct API caller can trigger them; the UI never sends such values. The response body is still the generic envelope and leaks nothing (E-16).

### F-04 Deleting a class often leaves the form open saying "This class no longer exists."   [severity: medium]   [area: UI]   (new)
- **Where:** `frontend/src/api/hooks.ts:60-66` with `ClassFormDialog.tsx:28-30, 59-66` and `ClassForm.tsx:99-103`.
- **Repro:** open any class → Delete → OK.
- **Actual / Expected:** the delete succeeds, but in **37 of 60 measured deletes** (both viewports) the dialog stays open on "This class no longer exists.", with no toast and no close. Expected: toast "Class deleted", form closes.
- **Cause:** the hook-level `onSuccess` returns `invalidateQueries({queryKey: ['classes']})`, which TanStack awaits. That refetches the open `['classes','detail',id]` query, which now 404s. `ClassFormDialog` swaps the form for the "no longer exists" banner, which unmounts `ClassForm` before the per-call `onSuccess` (toast and close) runs. Whether it gets stuck depends on render timing.
- **Proof:** E2E `classForm.spec.ts` F-12 (deletes all ten seeded classes, `test.fail`).
- **Suggested fix:** in `useDeleteClass`, `removeQueries({queryKey: queryKeys.detail(id)})` *before* invalidating, and don't await the invalidation (`onSuccess: () => { void qc.invalidateQueries(...) }`). Or close the dialog in the hook-level callback.

### F-05 On mobile a failed save looks like nothing happened   [severity: medium]   [area: UI]   (new)
- **Where:** `ClassForm.tsx:236-245` (panel after the fields) with the sticky `.actions` bar (`ClassForm.module.css:23-33`).
- **Repro:** 375 px, build demo scenario 3 and press "Add class".
- **Actual / Expected:** the "Not saved: 3 conflicts" panel renders **below** the sticky footer (panel top 925 px vs footer top 756 px in an 812 px viewport). The visible screen doesn't change at all. The `role="alert"` is announced to screen readers only. On desktop the heading is just visible at the bottom edge. Expected: the panel is scrolled into view, or focus moves to it.
- **Proof:** E2E `S-16` (`test.fail` on mobile); screenshot `screenshots/x6-after-409-mobile.png`.
- **Suggested fix:** after a 409, `panelRef.scrollIntoView({block: 'nearest'})` and focus the panel heading (`tabIndex={-1}`). Optionally also show a one-line summary next to the actions.

### F-06 A 409 with `conflicts: []` shows no message at all   [severity: medium]   [area: UI]   (H-4, confirmed)
- **Where:** `ClassForm.tsx:63-64, 113-116`; `ConflictPanel.tsx:25-31`.
- **Repro:** the `EXCLUDE` safety net firing (`_constraint_guard`, `services/classes.py:141-150`) returns `{"error":"schedule_conflict","message":"This class overlaps…","conflicts":[]}`. Reproduced on the backend by bypassing the engine (C-18) and in the UI by mocking the 409 (F-19).
- **Actual / Expected:** nothing visible. `ConflictPanel` returns `null` for an empty list, and `otherError` skips conflicts. Expected: the server `message` in a banner.
- **Proof:** `test_conflict_edges.py::test_c18_*` (passes: proves the payload), E2E F-19 (`test.fail`).
- **Suggested fix:** if `isConflict && conflicts.length === 0`, show `ErrorBanner message={saveError.message}`.

### F-07 Retry on the Add form can never recover   [severity: medium]   [area: UI]   (new)
- **Where:** `ClassFormDialog.tsx:39-46` (`existing.refetch()`) with `hooks.ts:25-31`.
- **Repro:** make `/api/rooms` fail once (500), open Add class, wait for the banner, restore the API, press Retry.
- **Actual / Expected:** Retry also calls `existing.refetch()` on the *disabled* detail query, which ignores `enabled` and fetches `GET /api/classes/undefined` → 400. The banner becomes "Couldn't load the form. Some fields are invalid." and stays. Expected: the form loads.
- **Proof:** E2E F-21 (`test.fail`) and F-21b (asserts the `/api/classes/undefined` request and its 400).
- **Suggested fix:** `if (classId !== undefined) existing.refetch()`, or refetch only the queries that errored.

### F-08 `/schedule/abc/edit` shows a misleading, unrecoverable error   [severity: medium]   [area: UI]   (H-7, confirmed)
- **Where:** `ClassFormDialog.tsx:18` (`Number(params.id)` → `NaN`).
- **Actual / Expected:** `GET /api/classes/NaN` → 400 → "Couldn't load the form. Some fields are invalid." with a Retry that always fails. Expected: "This class no longer exists." (no Retry).
- **Proof:** E2E F-16 (`test.fail`).
- **Suggested fix:** treat a non-integer id as not found before querying (`Number.isInteger(n) && n > 0`).

### F-09 Focus can leave the modal dialog   [severity: medium]   [area: a11y]   (H-9, confirmed)
- **Where:** `frontend/src/components/ui/Modal.tsx` (no focus trap, although it sets `aria-modal="true"`).
- **Repro:** open a class; press Shift+Tab from Course, or Tab past "Save changes".
- **Actual / Expected:** focus moves to the week strip, cards and FAB behind the dialog (19 of 73 key presses landed outside). Expected: focus cycles within the dialog (WCAG 2.4.3).
- **Proof:** E2E F-14 (`test.fail`).
- **Suggested fix:** use a native `<dialog>` with `showModal()` (built-in inertness), or set `inert` on the page behind and wrap Tab at the ends.

### F-10 Database down: every request hangs 30 s, then a generic 500   [severity: medium]   [area: API]
- **Where:** `backend/app/db.py:13-22` (pool with the default 30 s `timeout`); `/health` (`main.py:34-38`) behaves the same.
- **Repro:** start the API with `DATABASE_URL` pointing at a closed port; `GET /api/rooms`.
- **Actual:** `500 internal_error` after **30.2 s**, logged as `PoolTimeout`. The UI retries a 5xx once (`main.tsx:14-15`), so the schedule shows a skeleton for over a minute before the banner. `/health` also takes 30 s, so it's a poor liveness probe.
- **Suggested fix:** `ConnectionPool(timeout=5)`, map `PoolTimeout`/`OperationalError` to a `503 {"error":"unavailable"}`, and give `/health` a short timeout.

### F-11 API down behind the Vite proxy shows "Request failed (500)."   [severity: low]   [area: UI]   (H-8, confirmed)
- **Where:** `frontend/src/api/client.ts:37-42`; the dev proxy in `vite.config.ts`.
- **Repro:** run `npm run dev` with uvicorn stopped.
- **Actual / Expected:** the proxy answers `500 text/plain` with an empty body, so the UI shows "Couldn't load classes. Request failed (500)." The "Can't reach the server. Check that the API is running." message only appears on a real network error (U-13). The same happens in production behind any reverse proxy (502/504).
- **Proof:** live check plus `screenshots/h8-api-down-desktop.png`; E2E U-13b pins the message.
- **Suggested fix:** in `api()`, treat 502/503/504, or any 5xx without a JSON envelope, as the network error.

### F-12 A long unbroken course name overflows the card and the page scrolls sideways   [severity: low]   [area: UI]   (new)
- **Where:** `frontend/src/features/schedule/ClassCard.module.css:39-43` (`.course` has no `overflow-wrap`).
- **Repro:** a course name of 120 characters with no spaces (allowed: up to 200), viewed at 375 px.
- **Actual / Expected:** `scrollWidth` is 1129 px in a 375 px viewport and the title runs out of the card. Expected: the text wraps.
- **Proof:** E2E U-16 (`test.fail`).
- **Suggested fix:** `.course, .chapter { overflow-wrap: anywhere; }`.

### F-13 Closing the form while a save is in flight: saved, but no confirmation   [severity: low]   [area: UI]   (H-12, confirmed)
- **Where:** `ClassForm.tsx:86-96` (per-call `onSuccess`).
- **Actual:** the class is saved (201) and the list refreshes, but there is no "Class added" toast, and the view doesn't move to the saved date.
- **Proof:** E2E F-22 (`test.fail`).
- **Suggested fix:** show the toast from the hook-level `onSuccess` (pass a message), or block closing while `save.isPending`.

### F-14 Escape or a backdrop click discards typed input without asking   [severity: low]   [area: UI]   (H-10, confirmed)
- **Where:** `Modal.tsx:23-25, 57`.
- **Actual:** Escape, the × button and a backdrop click all close immediately. Focus correctly returns to the opener, but typed text is lost.
- **Proof:** E2E F-13 (passes and records the loss).
- **Suggested fix:** if the form is dirty, confirm before closing on Escape and backdrop (keep × and Cancel explicit).

### F-15 Delete stays enabled while a save is running, and vice versa   [severity: low]   [area: UI]   (H-11, confirmed)
- **Where:** `ClassForm.tsx:250-259` (each button only tracks its own `isPending`).
- **Actual:** with a slow API, "Saving…" is disabled but Delete is still clickable (seen in the exploratory pass). Deleting during an in-flight `PUT` gives an update that 404s or a delete that wins. The server stays consistent (R-4), but the UI messages can be confusing.
- **Suggested fix:** disable both actions while either mutation is pending.

### F-16 The student branch of the conflict query scans all past classes   [severity: low]   [area: engine]
- **Where:** `backend/app/repositories/conflicts.py:45` (`c.start_at < cand.e AND c.end_at > cand.s`).
- **Evidence:** `EXPLAIN ANALYZE` with 10,000 classes and 150,000 enrollments. The room and instructor branches use `ix_classes_*_time` and touch 1 row each. The student branch bitmap-scans `ix_classes_start` on `start_at < e` only: **3,200 rows read, 3,100 discarded**, and that count grows with every class ever held. Total 1.2 ms today, so this is fine now but grows linearly with history. The week-list query was 20 ms for 700 classes in a week (seq scan on enrollments; fine).
- **Suggested fix:** classes never cross midnight, so add `AND c.start_at > cand.s - interval '1 day'` to all three branches (an index range with both bounds).

### F-17 The 62-day cap actually allows 63 calendar days   [severity: low]   [area: docs]
- **Where:** `services/classes.py:40` (`(end - start).days > 62`); README "range capped at 62 days".
- **Actual:** `from=2027-03-01&to=2027-05-02` (63 days inclusive) → 200, one more → 400 "The range can be at most 62 days." Harmless, but the wording and the code disagree.
- **Proof:** `test_e7_range_cap_boundary` (pins the current rule).
- **Suggested fix:** use `>= 62` or reword as "62 days apart". Pick one.

### F-18 Smaller API inconsistencies   [severity: low]   [area: API]
- An offset on `end_at` only is reported under `fields.start_at` (`services/classes.py:107-108`), so the UI shows it on the Start field. *(E-8b)*
- A date-only `start_at` (`"2027-03-01"`) is accepted as midnight. This is reasonable, but undocumented. *(E-9)*
- `update_class` re-reads the class *after* the transaction commits (`services/classes.py:80`), so a concurrent delete can make a successful update return 404. Seen once in 20 R-4 rounds; the end state was still consistent.

### F-19 The edit form silently drops seconds   [severity: nit]   [area: UI]
- `timePart()` cuts `HH:MM:SS` to `HH:MM` (`dates.ts:45`; `formModel.ts:34-35`), so saving an untouched edit of a class created through the API at `14:00:30` rewrites it as `14:00:00`. *(Vitest `valuesFromClass` test)*

### F-20 Moving only Start past End shows no error until you press Save   [severity: nit]   [area: UI]
- The end-time error belongs to End, and client errors show only once that field has changed (`ClassForm.tsx:57-61`). *(E2E F-4b)*

### F-21 Server field errors for unknown keys are never shown   [severity: nit]   [area: UI]
- `fromServerFields` keeps e.g. `body`, but no field renders it. Only the generic "Some fields are invalid." banner shows. *(F-20, Vitest)*

### F-22 No error boundary   [severity: low]   [area: UI]   (H-5)
- Confirmed absent (`main.tsx`, `App.tsx`). I found **no reachable render crash** (H-6 doesn't crash, see below). This is a latent risk: any future render error would blank the page. Suggest a top-level `ErrorBoundary` with a reload button.

### F-23 Docs out of date after this review   [severity: low]   [area: docs]
- The README says "45 integration tests" (now 125 backend tests plus 43 unit tests plus 136 E2E tests), and lists "Frontend unit tests" and E2E under *Cut or not done* / *What I'd do next*. I didn't edit the README; update it once the fixes land.

---

## Hypotheses rejected

- **H-6 (blank page at `?date=9999-12-31` → Next week): rejected.** `addDays` gives `"10000-01-07"`, `useSelectedDate` rejects it, and the page simply falls back to today. No exception and no blank page (U-10). Leftovers are cosmetic: in that week the strip shows the two year-10000 days as "Wednesday, December 31" (`Intl.format(null)` = the 1970 epoch), and the list shows "Couldn't load classes. Some fields are invalid." because `to=10000-01-02` is a 400 (U-10b).
- **H-1 for room, instructor, class and exclude ids: rejected.** Only `student_ids` is affected (F-01).
- **`parseISODate` for years 0000–0099:** works as intended; they are rejected and the page falls back to today (U-9). Years 0100–0999 are rejected too (`toISODate` doesn't zero-pad), which is harmless.
- **Deadlocks between writes:** none in 50 rounds of mixed creates, updates and deletes with opposite student orders (R-5).
- **Update vs delete race producing a 500:** never in 20 rounds. Outcomes were 19× (200, 204) and 1× (404, 204), with no orphaned enrollments (R-4).

## Checklist results (§3)

**3.1 Conflict engine and SQL**
- Half-open predicate in all 3 overlap branches: **OK** (C-1, C-2, C-4 including seconds).
- `exclude_id` in room, instructor and student branches: **OK** (C-11, C-12, C-14, S-12).
- `cardinality('{}') > capacity` with 0 students: **OK** (existing test; C-9 at exactly capacity).
- One row per (student, class): **OK, intended** (C-6: one entry per student, sorted by name).
- Ordering `ord, resource_name, start_at` is deterministic: **OK** (C-6, C-7, S-7 group order).
- `EXPLAIN ANALYZE` at 10k classes: **F-16**.

**3.2 Transactions and locking**
- Same lock order on every path: **OK** (code review; R-5 found no deadlock).
- Update locks only the *new* room and instructor: **OK.** Moving away can only cause a stale 409 for a concurrent save (false positive, retryable), never a double booking (R-3).
- `validate_class` writes nothing and takes no locks: **OK** (code review; `conn.transaction()` with reads only).
- `_constraint_guard` maps only `ExclusionViolation`: **finding.** `CheckViolation` can't be reached (the payload checks run first). `ForeignKeyViolation` can't be reached either, because the referenced rows are locked. `DeadlockDetected` and `SerializationFailure` never occurred (R-1 to R-5). Only an empty-conflicts 409 is visible to users: **F-06**.
- Delete vs concurrent update: **OK.** The update gets 404 or 200, never 500 (R-4); see F-18 on the late re-read.

**3.3 Input validation and errors**
- H-1 **F-01** · H-2 **F-02** · H-3 **F-03** · 62-day off-by-one **F-17**.
- Datetime parsing: `Z`, `+02:00`, `+00:00` and a Unix number → 400 `start_at` **OK** (E-8). Date-only and seconds/microseconds: accepted and kept (E-9, E-9b; see F-18, F-19).
- `PATCH` → 405 `{error:"http_error", message:"Method Not Allowed"}`; unknown path → 404 `not_found`: **OK** (E-11).
- Body `[]`, `"x"`, empty, invalid JSON, `text/plain` → 400 envelope: **OK** (E-10).
- The 500 handler logs the stack and returns a generic body: **OK** (existing test plus E-16: no `Traceback`, `psycopg` or SQL text in any error body).
- Database unavailable: **F-10**.

**3.4 Frontend logic**
- H-4 **F-06** · H-5 **F-22** · H-6 *rejected* · H-7 **F-08** · H-8 **F-11** · H-9 **F-09** · H-10 **F-14** · H-11 **F-15** · H-12 **F-13**.
- `fromServerFields` with unknown keys: **F-21**.
- The live check ignores `/validate` errors: **acceptable.** Editing a class that was deleted elsewhere shows nothing live, but Save then shows "Class N was not found." and keeps the input (F-17 E2E). Opening a conflict link to a deleted class shows "This class no longer exists." (exploratory).
- `parseISODate` years 0000–0099: **OK** (Vitest, U-9).
- Client and server rules match: required course, end > start and same day (by construction) **OK**. There is no client `maxLength`; the server's 400 is shown on the Course field and the input is kept (F-5 E2E): **OK, by design**.

**3.5 Security and hygiene**
- All SQL is parameterised. `_SELECT_CLASSES.format()` only receives two constant `where` strings: **OK**.
- React escapes output; `<img src=x onerror=alert(1)>` renders as text and no dialog fires: **OK** (U-15). Long unbroken strings: **F-12**.
- No secrets committed; `.env` is git-ignored; no CORS: **OK**.

**3.6 Docs vs behaviour**
- All six README demo scenarios pass in the real UI at both viewports (S-1 to S-6), and the API table, envelope and 409 example match (E-11, E-16, C-15). The exceptions are **F-17** and **F-23**.

## Other results worth knowing

- **Concurrency (R-6):** 8 saves that share nothing finished in **0.33 s**; 8 saves sharing a student took **2.12 s** (each held its locks for 0.25 s, so they serialized as designed). This confirms "saves that share nothing never block each other".
- **Exploratory (§6):** 23:00–23:59 and 00:00 starts save and sort correctly. A class *ending* at midnight (23:00–24:00) can't be entered, which follows from the same-day rule (design limit). Changing the Date field to another week before saving moves the view there. Dots and the list stay in sync after quick saves and deletes. With a 2 s API delay, the skeleton, the form spinner and the disabled "Saving…" button all hold up (Delete stays enabled: F-15).
- **Responsive:** no horizontal scroll at 375 px on the schedule, empty day, form or conflict states. The FAB doesn't cover the last card when scrolled. All week-strip buttons fit and are ≥ 44 px tall. At 200% zoom (720 px CSS width) everything reflows, and Save is reachable.
- **Keyboard (S-15):** demo scenario 3 can be completed with only Tab, Space and Enter, and the conflicts are announced (`role="alert"`).
- **Not done:** the optional axe scan (§5.5). It would add `@axe-core/playwright`, and I kept the new dependencies to Vitest, Playwright and `@types/node`.

## Screenshots (`docs/review/screenshots/`)

`schedule-*`, `empty-*`, `form-live-*`, `conflict-s3-*`, `capacity-s4-*`, `error-*` at desktop and mobile; `fab-scrolled-mobile`, `zoom200-schedule`, `zoom200-form`, `x6-after-409-*` (F-05), `x4-deleted-link-*`, `h8-api-down-desktop` (F-11). They match `docs/screenshots/` in layout and styling; the only visual defects found are F-05 and F-12.

## How to run

```powershell
docker compose up -d --wait db
docker compose exec db psql -U schedule -c "CREATE DATABASE schedule_e2e OWNER schedule;"   # once
cd backend; .venv/Scripts/python -m pytest                     # 120 passed, 5 xfailed
cd ../frontend; npm test                                       # Vitest, 43 passed
npx playwright install chromium                                # once
npm run e2e                                                    # starts API (schedule_e2e) + Vite itself
```
