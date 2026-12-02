import type { ReactNode } from 'react'
import styles from './Field.module.css'

interface Props {
  id: string
  label: string
  error?: string
  hint?: ReactNode
  optional?: boolean
  children: ReactNode
}

/**
 * Label + control + hint/error. The control should set
 * `aria-describedby={describedBy(id, error, hint)}` (lib/a11y) and `aria-invalid`.
 */
export function Field({ id, label, error, hint, optional, children }: Props) {
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
        {optional && <span className={styles.optional}> (optional)</span>}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className={styles.error}>
          {error}
        </p>
      ) : hint ? (
        <div id={`${id}-hint`} className={styles.hint}>
          {hint}
        </div>
      ) : null}
    </div>
  )
}
