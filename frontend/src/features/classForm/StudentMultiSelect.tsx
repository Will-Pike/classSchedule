import { useId, useState } from 'react'
import type { Person } from '../../api/types'
import fieldStyles from '../../components/ui/Field.module.css'
import styles from './StudentMultiSelect.module.css'

interface Props {
  id: string
  students: Person[]
  value: number[]
  onChange: (ids: number[]) => void
  describedBy?: string
}

export function StudentMultiSelect({ id, students, value, onChange, describedBy }: Props) {
  const [query, setQuery] = useState('')
  const listId = useId()
  const selected = new Set(value)
  const q = query.trim().toLowerCase()
  const visible = q ? students.filter((s) => s.name.toLowerCase().includes(q)) : students

  const toggle = (sid: number) =>
    onChange(selected.has(sid) ? value.filter((v) => v !== sid) : [...value, sid])

  return (
    <div className={styles.wrap}>
      <div className={styles.toolbar}>
        <input
          id={id}
          type="search"
          className={fieldStyles.control}
          placeholder="Search students"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-controls={listId}
          aria-describedby={describedBy}
        />
        {value.length > 0 && (
          <button type="button" className={styles.clear} onClick={() => onChange([])}>
            Clear ({value.length})
          </button>
        )}
      </div>
      <ul id={listId} className={styles.list} aria-label="Students">
        {visible.map((s) => (
          <li key={s.id}>
            <label className={styles.option}>
              <input type="checkbox" checked={selected.has(s.id)} onChange={() => toggle(s.id)} />
              {s.name}
            </label>
          </li>
        ))}
        {visible.length === 0 && <li className={styles.none}>No students match “{query}”.</li>}
      </ul>
    </div>
  )
}
