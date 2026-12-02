import type { ClassSummary } from '../../api/types'
import { Icon } from '../../components/ui/Icon'
import { formatTimeRange } from '../../lib/dates'
import styles from './ClassCard.module.css'

export function ClassCard({ cls, onOpen }: { cls: ClassSummary; onOpen: () => void }) {
  const full = cls.enrolled_count >= cls.room.capacity
  return (
    <button type="button" className={styles.card} onClick={onOpen}>
      <div className={styles.time}>
        <Icon name="clock" />
        <span>{formatTimeRange(cls.start_at, cls.end_at)}</span>
      </div>
      <div className={styles.main}>
        <h3 className={styles.course}>{cls.course_name}</h3>
        {cls.chapter && <p className={styles.chapter}>{cls.chapter}</p>}
      </div>
      <dl className={styles.meta}>
        <div>
          <dt className="visually-hidden">Room</dt>
          <dd>
            <Icon name="room" /> {cls.room.name}
          </dd>
        </div>
        <div>
          <dt className="visually-hidden">Instructor</dt>
          <dd>
            <Icon name="instructor" /> {cls.instructor.name}
          </dd>
        </div>
        <div>
          <dt className="visually-hidden">Enrolled</dt>
          <dd className={full ? styles.full : undefined}>
            <Icon name="student" /> {cls.enrolled_count}/{cls.room.capacity}
          </dd>
        </div>
      </dl>
    </button>
  )
}

export function ClassCardSkeleton() {
  return (
    <div className={`${styles.card} ${styles.skeleton}`} aria-hidden="true">
      <span className={styles.bar} data-w="sm" />
      <span className={styles.bar} data-w="lg" />
      <span className={styles.bar} data-w="md" />
    </div>
  )
}
