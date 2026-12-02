// Mirrors backend/app/schemas.py.

export interface Room {
  id: number
  name: string
  capacity: number
}

export interface Person {
  id: number
  name: string
}

export interface ClassSummary {
  id: number
  course_name: string
  chapter: string
  start_at: string
  end_at: string
  room: Room
  instructor: Person
  enrolled_count: number
}

export interface ClassDetail extends ClassSummary {
  student_ids: number[]
}

export interface ClassInput {
  course_name: string
  chapter: string
  room_id: number
  instructor_id: number
  start_at: string
  end_at: string
  student_ids: number[]
}

export type ConflictType = 'room' | 'instructor' | 'student' | 'capacity'

export interface Conflict {
  type: ConflictType
  resource: { id: number; name: string }
  conflicting_class?: { id: number; course: string; start_at: string; end_at: string }
  details?: { enrolled: number; capacity: number }
  message: string
}

/** The error envelope every non-2xx response uses. */
export interface ErrorBody {
  error: string
  message: string
  fields?: Record<string, string>
  conflicts?: Conflict[]
}

export interface ReferenceData {
  rooms: Room[]
  instructors: Person[]
  students: Person[]
}
