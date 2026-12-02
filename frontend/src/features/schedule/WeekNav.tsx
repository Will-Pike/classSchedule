import { Button } from '../../components/ui/Button'
import { Icon } from '../../components/ui/Icon'
import {
  addDays,
  formatDayOfMonth,
  formatLongDay,
  formatWeekRange,
  formatWeekday,
  todayISO,
  weekDays,
  type ISODate,
} from '../../lib/dates'
import styles from './WeekNav.module.css'

interface Props {
  date: ISODate
  daysWithClasses: Set<ISODate>
  onChange: (date: ISODate) => void
}

export function WeekNav({ date, daysWithClasses, onChange }: Props) {
  const today = todayISO()
  return (
    <nav className={styles.nav} aria-label="Week">
      <div className={styles.top}>
        <p className={styles.range} aria-live="polite">
          {formatWeekRange(date)}
        </p>
        <div className={styles.controls}>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onChange(addDays(date, -7))}
            aria-label="Previous week"
          >
            <Icon name="chevronLeft" />
          </Button>
          <Button size="sm" onClick={() => onChange(today)} disabled={date === today}>
            Today
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onChange(addDays(date, 7))}
            aria-label="Next week"
          >
            <Icon name="chevronRight" />
          </Button>
        </div>
      </div>

      <ol className={styles.days}>
        {weekDays(date).map((day) => {
          const selected = day === date
          const hasClasses = daysWithClasses.has(day)
          return (
            <li key={day}>
              <button
                type="button"
                className={[styles.day, selected && styles.selected, day === today && styles.today]
                  .filter(Boolean)
                  .join(' ')}
                aria-pressed={selected}
                aria-label={`${formatLongDay(day)}${hasClasses ? ', has classes' : ''}`}
                onClick={() => onChange(day)}
              >
                <span className={styles.weekday}>{formatWeekday(day)}</span>
                <span className={styles.dayNum}>{formatDayOfMonth(day)}</span>
                <span className={hasClasses ? styles.dot : styles.noDot} aria-hidden="true" />
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
