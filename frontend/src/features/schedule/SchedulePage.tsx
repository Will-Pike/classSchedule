import { useMemo } from 'react'
import { Outlet, useNavigate, useSearchParams } from 'react-router-dom'
import { useWeekClasses } from '../../api/hooks'
import { Button } from '../../components/ui/Button'
import { EmptyState, ErrorBanner } from '../../components/ui/Feedback'
import { Icon } from '../../components/ui/Icon'
import {
  datePart,
  formatDay,
  formatLongDay,
  parseISODate,
  todayISO,
  type ISODate,
} from '../../lib/dates'
import { ClassList, ClassListSkeleton } from './ClassList'
import { WeekNav } from './WeekNav'
import styles from './SchedulePage.module.css'

/** The selected date lives in the URL (?date=YYYY-MM-DD), so refresh, back and links work. */
// eslint-disable-next-line react-refresh/only-export-components
export function useSelectedDate(): ISODate {
  const [params] = useSearchParams()
  const raw = params.get('date')
  return parseISODate(raw) ? raw! : todayISO()
}

export function SchedulePage() {
  const date = useSelectedDate()
  const navigate = useNavigate()
  const [, setParams] = useSearchParams()
  const week = useWeekClasses(date)

  const dayClasses = useMemo(
    () => (week.data ?? []).filter((c) => datePart(c.start_at) === date),
    [week.data, date],
  )
  const daysWithClasses = useMemo(
    () => new Set((week.data ?? []).map((c) => datePart(c.start_at))),
    [week.data],
  )

  const setDate = (d: ISODate) => setParams({ date: d })
  const addClass = () => navigate(`/schedule/new?date=${date}`)
  const openClass = (id: number) => navigate(`/schedule/${id}/edit?date=${date}`)

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Class Schedule</h1>
        <Button variant="primary" onClick={addClass} className={styles.addDesktop}>
          <Icon name="plus" /> Add Class
        </Button>
      </header>

      <WeekNav date={date} daysWithClasses={daysWithClasses} onChange={setDate} />

      <section className={styles.day} aria-labelledby="day-heading">
        <h2 id="day-heading" className={styles.dayHeading}>
          {formatLongDay(date)}
          {week.data && (
            <span className={styles.count}>
              {dayClasses.length} {dayClasses.length === 1 ? 'class' : 'classes'}
            </span>
          )}
        </h2>

        {week.isPending ? (
          <ClassListSkeleton />
        ) : week.isError ? (
          <ErrorBanner
            message={`Couldn't load classes. ${week.error.message}`}
            onRetry={() => week.refetch()}
          />
        ) : dayClasses.length === 0 ? (
          <EmptyState
            title={`No classes on ${formatDay(date)}`}
            action={
              <Button variant="primary" onClick={addClass}>
                <Icon name="plus" /> Add Class
              </Button>
            }
          />
        ) : (
          <ClassList classes={dayClasses} onOpen={openClass} />
        )}
      </section>

      <button type="button" className={styles.fab} onClick={addClass} aria-label="Add class">
        <Icon name="plus" size={24} />
      </button>

      {/* Create / edit form renders here, layered over the schedule. */}
      <Outlet />
    </div>
  )
}
