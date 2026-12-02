import { Link } from 'react-router-dom'
import type { Conflict, ConflictType } from '../../api/types'
import { Icon } from '../../components/ui/Icon'
import { Spinner } from '../../components/ui/Spinner'
import { datePart } from '../../lib/dates'
import styles from './ConflictPanel.module.css'

const GROUPS: { type: ConflictType; label: string }[] = [
  { type: 'room', label: 'Room' },
  { type: 'instructor', label: 'Instructor' },
  { type: 'student', label: 'Students' },
  { type: 'capacity', label: 'Capacity' },
]

interface Props {
  conflicts: Conflict[]
  /** "saved" = the server rejected a save (409); "live" = dry-run preview. */
  source: 'saved' | 'live'
  checking?: boolean
  currentClassId?: number
}

/** All conflicts, grouped by type, each in plain language with a link to the other class. */
export function ConflictPanel({ conflicts, source, checking, currentClassId }: Props) {
  if (conflicts.length === 0) {
    return checking ? (
      <p className={styles.checking}>
        <Spinner /> Checking for conflicts…
      </p>
    ) : null
  }

  const n = conflicts.length
  // Link each other class once, on its first mention, rather than on every row.
  const linked = new Set<number>()
  return (
    <section
      className={styles.panel}
      role={source === 'saved' ? 'alert' : 'status'}
      aria-labelledby="conflict-heading"
    >
      <h3 id="conflict-heading" className={styles.heading}>
        {source === 'saved'
          ? `Not saved: ${n} conflict${n === 1 ? '' : 's'}`
          : `${n} conflict${n === 1 ? '' : 's'} with this time`}
        {checking && <Spinner />}
      </h3>
      {GROUPS.map(({ type, label }) => {
        const items = conflicts.filter((c) => c.type === type)
        if (items.length === 0) return null
        return (
          <div key={type} className={styles.group} data-type={type}>
            <h4 className={styles.groupTitle}>
              <Icon name={type} /> {label}
            </h4>
            <ul className={styles.items}>
              {items.map((c, i) => {
                const other = c.conflicting_class
                const showLink = !!other && other.id !== currentClassId && !linked.has(other.id)
                if (showLink) linked.add(other.id)
                return (
                  <li key={`${c.resource.id}-${other?.id ?? i}`}>
                    {c.message}{' '}
                    {showLink && (
                      <Link
                        className={styles.link}
                        to={`/schedule/${other.id}/edit?date=${datePart(other.start_at)}`}
                      >
                        Open {other.course}
                      </Link>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
    </section>
  )
}
