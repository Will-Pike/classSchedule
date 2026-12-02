import { useRef, useState, type FormEvent } from 'react'
import { ApiError } from '../../api/client'
import { useConflictCheck, useDeleteClass, useSaveClass } from '../../api/hooks'
import type { ClassDetail, ReferenceData } from '../../api/types'
import { Button } from '../../components/ui/Button'
import { ErrorBanner, WarningNote } from '../../components/ui/Feedback'
import { Field } from '../../components/ui/Field'
import fieldStyles from '../../components/ui/Field.module.css'
import { describedBy } from '../../lib/a11y'
import { ConflictPanel } from './ConflictPanel'
import {
  capacityInfo,
  fromServerFields,
  toInput,
  validate,
  type FormErrors,
  type FormField,
  type FormValues,
} from './formModel'
import { StudentMultiSelect } from './StudentMultiSelect'
import styles from './ClassForm.module.css'

interface Props {
  classId?: number
  initial: FormValues
  reference: ReferenceData
  onSaved: (saved: ClassDetail) => void
  onDeleted: () => void
  onCancel: () => void
}

const FIELD_ORDER: FormField[] = [
  'course_name',
  'chapter',
  'date',
  'start',
  'end',
  'room_id',
  'instructor_id',
  'student_ids',
]

export function ClassForm({ classId, initial, reference, onSaved, onDeleted, onCancel }: Props) {
  const [values, setValues] = useState(initial)
  const [submitted, setSubmitted] = useState(false)
  const [serverErrors, setServerErrors] = useState<FormErrors>({})
  const formRef = useRef<HTMLFormElement>(null)

  const save = useSaveClass()
  const remove = useDeleteClass()
  const live = useConflictCheck(toInput(values), classId)

  // Client errors show once a field has been changed, or after a submit attempt.
  // Deliberately not on blur: an error appearing on blur shifts the layout under
  // the pointer and swallows the click on Save. Server field errors (400) show
  // until that field changes.
  const clientErrors = validate(values)
  const errors: FormErrors = { ...serverErrors }
  for (const [field, msg] of Object.entries(clientErrors) as [FormField, string][]) {
    if (submitted || values[field] !== initial[field]) errors[field] ??= msg
  }

  const saveError = save.error instanceof ApiError ? save.error : null
  const savedConflicts = saveError?.isConflict ? (saveError.body.conflicts ?? []) : null
  const capacity = capacityInfo(values, reference.rooms)

  function set<K extends FormField>(field: K, value: FormValues[K]) {
    setValues((v) => ({ ...v, [field]: value }))
    setServerErrors((prev) => {
      const next = { ...prev }
      delete next[field]
      return next
    })
    if (save.isError) save.reset() // a fresh edit replaces the last save's 409 with live checks
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    setSubmitted(true)
    const input = toInput(values)
    if (!input) {
      const first = FIELD_ORDER.find((f) => clientErrors[f])
      formRef.current?.querySelector<HTMLElement>(`#f-${first}`)?.focus()
      return
    }
    save.mutate(
      { id: classId, input },
      {
        onSuccess: onSaved,
        onError: (err) => {
          if (err instanceof ApiError && err.isValidation) {
            setServerErrors(fromServerFields(err.body.fields))
          }
        },
      },
    )
  }

  function onDelete() {
    if (classId === undefined) return
    if (!window.confirm(`Delete “${initial.course_name}”? This can't be undone.`)) return
    remove.mutate(classId, { onSuccess: onDeleted })
  }

  // Shared props for a text-like control.
  const control = (field: FormField, hint?: unknown) => ({
    id: `f-${field}`,
    className: fieldStyles.control,
    'aria-invalid': errors[field] ? true : undefined,
    'aria-describedby': describedBy(`f-${field}`, errors[field], hint),
  })

  const otherError =
    save.error && !saveError?.isConflict && !saveError?.isValidation
      ? save.error.message
      : remove.error?.message

  return (
    <form ref={formRef} className={styles.form} onSubmit={onSubmit} noValidate>
      <div className={styles.grid}>
        <div className={styles.full}>
          <Field id="f-course_name" label="Course" error={errors.course_name}>
            <input
              {...control('course_name')}
              value={values.course_name}
              onChange={(e) => set('course_name', e.target.value)}
              placeholder="e.g. Algebra I"
              autoComplete="off"
            />
          </Field>
        </div>

        <div className={styles.full}>
          <Field id="f-chapter" label="Chapter / topic" optional error={errors.chapter}>
            <input
              {...control('chapter')}
              value={values.chapter}
              onChange={(e) => set('chapter', e.target.value)}
              placeholder="e.g. Ch. 3: Linear equations"
              autoComplete="off"
            />
          </Field>
        </div>

        <div className={styles.dateCell}>
          <Field id="f-date" label="Date" error={errors.date}>
            <input
              {...control('date')}
              type="date"
              value={values.date}
              onChange={(e) => set('date', e.target.value)}
            />
          </Field>
        </div>
        <Field id="f-start" label="Start" error={errors.start}>
          <input
            {...control('start')}
            type="time"
            step={300}
            value={values.start}
            onChange={(e) => set('start', e.target.value)}
          />
        </Field>
        <Field id="f-end" label="End" error={errors.end}>
          <input
            {...control('end')}
            type="time"
            step={300}
            value={values.end}
            onChange={(e) => set('end', e.target.value)}
          />
        </Field>

        <div className={styles.half}>
          <Field id="f-room_id" label="Room" error={errors.room_id}>
            <select
              {...control('room_id')}
              value={values.room_id}
              onChange={(e) => set('room_id', e.target.value)}
            >
              <option value="">Select a room</option>
              {reference.rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.capacity} seats)
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className={styles.half}>
          <Field id="f-instructor_id" label="Instructor" error={errors.instructor_id}>
            <select
              {...control('instructor_id')}
              value={values.instructor_id}
              onChange={(e) => set('instructor_id', e.target.value)}
            >
              <option value="">Select an instructor</option>
              {reference.instructors.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className={styles.full}>
          <Field
            id="f-student_ids"
            label="Students"
            error={errors.student_ids}
            hint={
              capacity
                ? `${capacity.enrolled} / ${capacity.room.capacity} seats in ${capacity.room.name}`
                : `${values.student_ids.length} selected`
            }
          >
            <StudentMultiSelect
              id="f-student_ids"
              students={reference.students}
              value={values.student_ids}
              onChange={(ids) => set('student_ids', ids)}
              describedBy={describedBy('f-student_ids', errors.student_ids, true)}
            />
          </Field>
          {capacity?.over && (
            <WarningNote>
              {capacity.enrolled} students selected, but {capacity.room.name} holds{' '}
              {capacity.room.capacity}. Pick a bigger room or remove{' '}
              {capacity.enrolled - capacity.room.capacity}.
            </WarningNote>
          )}
        </div>
      </div>

      {savedConflicts ? (
        <ConflictPanel conflicts={savedConflicts} source="saved" currentClassId={classId} />
      ) : (
        <ConflictPanel
          conflicts={live.data?.conflicts ?? []}
          source="live"
          checking={live.isFetching}
          currentClassId={classId}
        />
      )}
      {saveError?.isValidation && <ErrorBanner message={saveError.message} />}
      {otherError && <ErrorBanner message={otherError} />}

      <div className={styles.actions}>
        {classId !== undefined && (
          <Button variant="danger" onClick={onDelete} loading={remove.isPending}>
            Delete
          </Button>
        )}
        <span className={styles.spacer} />
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {save.isPending ? 'Saving…' : classId !== undefined ? 'Save changes' : 'Add class'}
        </Button>
      </div>
    </form>
  )
}
