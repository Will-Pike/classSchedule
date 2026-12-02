/** The id a field's control should point aria-describedby at (error wins over hint). */
export function describedBy(id: string, error?: string, hint?: unknown): string | undefined {
  return error ? `${id}-error` : hint ? `${id}-hint` : undefined
}
