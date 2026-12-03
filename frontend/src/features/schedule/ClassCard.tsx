import type { ClassSummary } from '../../api/types'
import { Icon } from '../../components/ui/Icon'
import { formatTimeRange, timePart } from '../../lib/dates'
import styles from './ClassCard.module.css'

/** Card colours cycle by position in the day's list: indigo, pink, cyan. */
const TONES = ['indigo', 'pink', 'cyan'] as const

export function ClassCard({
  cls,
  index,
  onOpen,
}: {
  cls: ClassSummary
  index: number
  onOpen: () => void
}) {
  const full = cls.enrolled_count >= cls.room.capacity
  return (
    <div className={styles.row}>
      {/* Visible times sit outside the card; the button carries its own copy for screen readers. */}
      <div className={styles.times} aria-hidden="true">
        <time className={styles.start} dateTime={cls.start_at}>
          {timePart(cls.start_at)}
        </time>
        <time className={styles.end} dateTime={cls.end_at}>
          {timePart(cls.end_at)}
        </time>
      </div>
      <button
        type="button"
        className={styles.card}
        data-tone={TONES[index % TONES.length]}
        onClick={onOpen}
      >
        <span className="visually-hidden">{formatTimeRange(cls.start_at, cls.end_at)}, </span>
        <div className={styles.main}>
          <h3 className={styles.course}>{cls.course_name}</h3>
          {cls.chapter && <p className={styles.chapter}>{cls.chapter}</p>}
          <dl className={styles.details}>
            <div>
              <dt className="visually-hidden">Room</dt>
              <dd className={styles.chip}>
                <Icon name="room" /> {cls.room.name}
              </dd>
            </div>
            <div>
              <dt className="visually-hidden">Instructor</dt>
              <dd className={styles.chip}>
                <Icon name="instructor" /> {cls.instructor.name}
              </dd>
            </div>
          </dl>
        </div>
        <dl className={styles.meta}>
          <div>
            <dt className="visually-hidden">Enrolled</dt>
            <dd className={full ? styles.full : undefined}>
              <Icon name="student" /> {cls.enrolled_count}/{cls.room.capacity}
              {full && <span className="visually-hidden"> (full)</span>}
            </dd>
          </div>
        </dl>
      </button>
    </div>
  )
}

export function ClassCardSkeleton() {
  return (
    <div className={styles.row} aria-hidden="true">
      <div className={styles.times}>
        <span className={styles.bar} data-w="time" />
      </div>
      <div className={`${styles.card} ${styles.skeleton}`}>
        <span className={styles.bar} data-w="sm" />
        <span className={styles.bar} data-w="lg" />
        <span className={styles.bar} data-w="md" />
      </div>
    </div>
  )
}
