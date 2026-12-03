import { describe, expect, it } from 'vitest'
import type { ClassDetail, Room } from '../../api/types'
import {
  capacityInfo,
  emptyValues,
  fromServerFields,
  toInput,
  validate,
  valuesFromClass,
  type FormValues,
} from './formModel'

const valid = (over: Partial<FormValues> = {}): FormValues => ({
  ...emptyValues('2027-03-01'),
  course_name: 'Algebra I',
  room_id: '2',
  instructor_id: '1',
  ...over,
})

describe('validate', () => {
  it('flags every required field on an empty form', () => {
    expect(validate(emptyValues('2027-03-01'))).toEqual({
      course_name: 'Course is required.',
      room_id: 'Pick a room.',
      instructor_id: 'Pick an instructor.',
    })
  })

  it('treats a whitespace-only course as empty', () => {
    expect(validate(valid({ course_name: '   ' })).course_name).toBe('Course is required.')
  })

  it.each([
    ['10:00', '10:00'],
    ['10:00', '09:59'],
  ])('refuses end %s -> %s', (start, end) => {
    expect(validate(valid({ start, end })).end).toBe('End time must be after start time.')
  })

  it('requires start and end', () => {
    expect(validate(valid({ start: '' })).start).toBe('Start time is required.')
    expect(validate(valid({ end: '' })).end).toBe('End time is required.')
  })

  it('refuses an impossible date', () => {
    expect(validate(valid({ date: '2027-02-30' })).date).toBe('Pick a date.')
  })

  it('passes a valid form', () => {
    expect(validate(valid())).toEqual({})
  })

  it('has no length limit (the server enforces 200; see F-5)', () => {
    expect(validate(valid({ course_name: 'x'.repeat(201) }))).toEqual({})
  })
})

describe('toInput', () => {
  it('returns null when invalid', () => {
    expect(toInput(emptyValues('2027-03-01'))).toBeNull()
  })

  it('trims, combines date and time, and sorts students without mutating', () => {
    const ids = [5, 1, 3]
    const input = toInput(valid({ course_name: '  Alg  ', chapter: ' Ch 1 ', student_ids: ids }))
    expect(input).toEqual({
      course_name: 'Alg',
      chapter: 'Ch 1',
      room_id: 2,
      instructor_id: 1,
      start_at: '2027-03-01T09:00:00',
      end_at: '2027-03-01T10:00:00',
      student_ids: [1, 3, 5],
    })
    expect(ids).toEqual([5, 1, 3])
  })
})

describe('fromServerFields', () => {
  it('maps API names onto form fields', () => {
    expect(
      fromServerFields({ start_at: 'a', end_at: 'b', room_id: 'c', course_name: 'd' }),
    ).toEqual({ start: 'a', end: 'b', room_id: 'c', course_name: 'd' })
  })

  it('keeps keys the form does not have (they are never rendered)', () => {
    expect(fromServerFields({ body: 'x' })).toEqual({ body: 'x' })
  })

  it('handles a missing fields object', () => {
    expect(fromServerFields(undefined)).toEqual({})
  })
})

describe('capacityInfo', () => {
  const rooms: Room[] = [{ id: 2, name: 'Lab 3', capacity: 2 }]

  it('is null without a room', () => {
    expect(capacityInfo(valid({ room_id: '' }), rooms)).toBeNull()
  })

  it('equal is not over; one more is over', () => {
    expect(capacityInfo(valid({ student_ids: [1, 2] }), rooms)?.over).toBe(false)
    expect(capacityInfo(valid({ student_ids: [1, 2, 3] }), rooms)?.over).toBe(true)
  })
})

describe('valuesFromClass', () => {
  const cls: ClassDetail = {
    id: 7,
    course_name: 'Physics',
    chapter: 'Ch. 7',
    start_at: '2027-03-03T14:00:30',
    end_at: '2027-03-03T15:00:00',
    room: { id: 1, name: 'A101', capacity: 30 },
    instructor: { id: 4, name: 'Dr. Patel' },
    enrolled_count: 2,
    student_ids: [3, 9],
  }

  it('prefills the form', () => {
    expect(valuesFromClass(cls)).toEqual({
      course_name: 'Physics',
      chapter: 'Ch. 7',
      date: '2027-03-03',
      start: '14:00',
      end: '15:00',
      room_id: '1',
      instructor_id: '4',
      student_ids: [3, 9],
    })
  })

  it('drops seconds, so saving an untouched edit rewrites 14:00:30 as 14:00:00', () => {
    expect(toInput(valuesFromClass(cls))!.start_at).toBe('2027-03-03T14:00:00')
  })
})
