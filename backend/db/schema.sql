-- Class Schedule Manager schema (PostgreSQL 16).
--
-- The service layer (app/services/conflicts.py) is the primary conflict check and
-- produces the user-facing 409. Constraints here are the second line of defence:
-- they make invalid rows impossible even if a bug or a manual INSERT bypasses the API.
--
-- Applied by `python -m db.seed`, which drops and recreates everything (idempotent).

DROP TABLE IF EXISTS enrollments, classes, students, instructors, rooms CASCADE;

-- btree_gist lets a GiST exclusion constraint mix "=" on integers with "&&" on ranges.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE rooms (
  id       SERIAL PRIMARY KEY,
  name     TEXT NOT NULL UNIQUE,
  capacity INT  NOT NULL CHECK (capacity > 0)
);

CREATE TABLE instructors (
  id   SERIAL PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE students (
  id   SERIAL PRIMARY KEY,
  name TEXT NOT NULL
);

-- Times are TIMESTAMP WITHOUT TIME ZONE in one institution-local zone (see README).
-- Intervals are half-open [start_at, end_at): a class ending at 11:00 does not
-- overlap one starting at 11:00.
CREATE TABLE classes (
  id            SERIAL PRIMARY KEY,
  course_name   TEXT NOT NULL CHECK (btrim(course_name) <> ''),
  chapter       TEXT NOT NULL DEFAULT '',
  room_id       INT  NOT NULL REFERENCES rooms(id),
  instructor_id INT  NOT NULL REFERENCES instructors(id),
  start_at      TIMESTAMP NOT NULL,
  end_at        TIMESTAMP NOT NULL,
  CONSTRAINT classes_end_after_start CHECK (end_at > start_at),
  CONSTRAINT classes_same_day        CHECK (start_at::date = end_at::date),

  -- Safety net: the database itself refuses double-booked rooms and instructors.
  -- tsrange() defaults to '[)', so adjacent classes are allowed. A violation
  -- (SQLSTATE 23P01) is mapped to a 409 by the API. Students cannot be covered
  -- this way without copying times into enrollments; row locks cover them instead.
  CONSTRAINT classes_no_room_overlap
    EXCLUDE USING gist (room_id WITH =, tsrange(start_at, end_at) WITH &&),
  CONSTRAINT classes_no_instructor_overlap
    EXCLUDE USING gist (instructor_id WITH =, tsrange(start_at, end_at) WITH &&)
);

CREATE TABLE enrollments (
  class_id   INT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id INT NOT NULL REFERENCES students(id),
  PRIMARY KEY (class_id, student_id)
);

-- Indexes that serve the overlap queries and the week view. The exclusion
-- constraints above also create GiST indexes on (room_id, range) and
-- (instructor_id, range); these B-trees serve the plain comparison predicates.
CREATE INDEX ix_classes_room_time       ON classes (room_id, start_at, end_at);
CREATE INDEX ix_classes_instructor_time ON classes (instructor_id, start_at, end_at);
CREATE INDEX ix_classes_start           ON classes (start_at);
CREATE INDEX ix_enrollments_student     ON enrollments (student_id, class_id);
