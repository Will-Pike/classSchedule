import { useCallback } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ApiError } from '../../api/client'
import { useClass, useReferenceData } from '../../api/hooks'
import { ErrorBanner } from '../../components/ui/Feedback'
import { Modal } from '../../components/ui/Modal'
import { Spinner } from '../../components/ui/Spinner'
import { useToast } from '../../components/ui/Toast'
import { datePart } from '../../lib/dates'
import { useSelectedDate } from '../schedule/SchedulePage'
import { ClassForm } from './ClassForm'
import { emptyValues, valuesFromClass } from './formModel'
import styles from './ClassFormDialog.module.css'

/** Route element for /schedule/new and /schedule/:id/edit. */
export function ClassFormDialog() {
  const params = useParams()
  const classId = params.id !== undefined ? Number(params.id) : undefined
  const date = useSelectedDate()
  const navigate = useNavigate()
  const toast = useToast()

  const reference = useReferenceData()
  const existing = useClass(classId)

  const close = useCallback(() => navigate(`/schedule?date=${date}`), [navigate, date])

  const loading = reference.isPending || (classId !== undefined && existing.isPending)
  const error = reference.error ?? existing.error
  const notFound = error instanceof ApiError && error.status === 404

  return (
    <Modal title={classId !== undefined ? 'Edit class' : 'Add class'} onClose={close}>
      {error ? (
        <ErrorBanner
          message={
            notFound ? 'This class no longer exists.' : `Couldn't load the form. ${error.message}`
          }
          onRetry={
            notFound
              ? undefined
              : () => {
                  reference.refetch()
                  existing.refetch()
                }
          }
        />
      ) : loading ? (
        <div className={styles.loading}>
          <Spinner size="lg" label="Loading" />
        </div>
      ) : (
        <ClassForm
          key={classId ?? 'new'}
          classId={classId}
          initial={existing.data ? valuesFromClass(existing.data) : emptyValues(date)}
          reference={reference.data!}
          onCancel={close}
          onSaved={(saved) => {
            toast(classId !== undefined ? 'Class updated' : 'Class added')
            navigate(`/schedule?date=${datePart(saved.start_at)}`)
          }}
          onDeleted={() => {
            toast('Class deleted')
            close()
          }}
        />
      )}
    </Modal>
  )
}
