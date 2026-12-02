import type { ClassDetail, ClassInput, Room } from '../../api/types'
import { combine, datePart, parseISODate, timePart, type ISODate } from '../../lib/dates'

/** What the inputs hold: strings until they're turned into a ClassInput. */
export interface FormValues {
  course_name: string
  chapter: string
  date: ISODate
  start: string // HH:MM
  end: string // HH:MM
  room_id: string
  instructor_id: string
  student_ids: number[]
}

export type FormField = keyof FormValues
export type FormErrors = Partial<Record<FormField, string>>

export const emptyValues = (date: ISODate): FormValues => ({
  course_name: '',
  chapter: '',
  date,
  start: '09:00',
  end: '10:00',
  room_id: '',
  instructor_id: '',
  student_ids: [],
})

export const valuesFromClass = (c: ClassDetail): FormValues => ({
  course_name: c.course_name,
  chapter: c.chapter,
  date: datePart(c.start_at),
  start: timePart(c.start_at),
  end: timePart(c.end_at),
  room_id: String(c.room.id),
  instructor_id: String(c.instructor.id),
  student_ids: c.student_ids,
})

/** Client-side checks. The server re-checks everything; these just save a round trip. */
export function validate(v: FormValues): FormErrors {
  const errors: FormErrors = {}
  if (!v.course_name.trim()) errors.course_name = 'Course is required.'
  if (!parseISODate(v.date)) errors.date = 'Pick a date.'
  if (!v.start) errors.start = 'Start time is required.'
  if (!v.end) errors.end = 'End time is required.'
  else if (v.start && v.end <= v.start) errors.end = 'End time must be after start time.'
  if (!v.room_id) errors.room_id = 'Pick a room.'
  if (!v.instructor_id) errors.instructor_id = 'Pick an instructor.'
  return errors
}

/** A ClassInput if the values pass client checks, else null. */
export function toInput(v: FormValues): ClassInput | null {
  if (Object.keys(validate(v)).length > 0) return null
  return {
    course_name: v.course_name.trim(),
    chapter: v.chapter.trim(),
    room_id: Number(v.room_id),
    instructor_id: Number(v.instructor_id),
    start_at: combine(v.date, v.start),
    end_at: combine(v.date, v.end),
    student_ids: [...v.student_ids].sort((a, b) => a - b),
  }
}

/** Map a 400's `fields` (API names) onto form fields. */
export function fromServerFields(fields: Record<string, string> = {}): FormErrors {
  const map: Record<string, FormField> = { start_at: 'start', end_at: 'end' }
  const errors: FormErrors = {}
  for (const [key, msg] of Object.entries(fields)) {
    const field = map[key] ?? (key as FormField)
    errors[field] = msg
  }
  return errors
}

export function capacityInfo(v: FormValues, rooms: Room[]) {
  const room = rooms.find((r) => String(r.id) === v.room_id)
  if (!room) return null
  return { room, enrolled: v.student_ids.length, over: v.student_ids.length > room.capacity }
}
