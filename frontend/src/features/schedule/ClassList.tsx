import type { ClassSummary } from '../../api/types'
import { ClassCard, ClassCardSkeleton } from './ClassCard'
import styles from './ClassList.module.css'

export function ClassList({
  classes,
  onOpen,
}: {
  classes: ClassSummary[]
  onOpen: (id: number) => void
}) {
  return (
    <ul className={styles.list}>
      {classes.map((c, i) => (
        <li key={c.id}>
          <ClassCard cls={c} index={i} onOpen={() => onOpen(c.id)} />
        </li>
      ))}
    </ul>
  )
}

export function ClassListSkeleton() {
  return (
    <ul className={styles.list} aria-busy="true" aria-label="Loading classes">
      {[0, 1, 2].map((i) => (
        <li key={i}>
          <ClassCardSkeleton />
        </li>
      ))}
    </ul>
  )
}
