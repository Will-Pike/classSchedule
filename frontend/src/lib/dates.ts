/**
 * Calendar helpers. Dates travel as 'YYYY-MM-DD' strings and datetimes as the
 * API's local wall-clock 'YYYY-MM-DDTHH:MM:SS' (no time zone; see README), so
 * nothing here converts between zones.
 */

export type ISODate = string

const pad = (n: number) => String(n).padStart(2, '0')

export function toISODate(d: Date): ISODate {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Parse 'YYYY-MM-DD' as a local date; null if malformed or not a real day. */
export function parseISODate(s: string | null | undefined): Date | null {
  const m = s ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) : null
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return toISODate(d) === s ? d : null
}

export const todayISO = (): ISODate => toISODate(new Date())

export function addDays(date: ISODate, n: number): ISODate {
  const d = parseISODate(date)!
  d.setDate(d.getDate() + n)
  return toISODate(d)
}

/** Monday of the week containing `date`. */
export function startOfWeek(date: ISODate): ISODate {
  const d = parseISODate(date)!
  return addDays(date, -((d.getDay() + 6) % 7))
}

export function weekDays(date: ISODate): ISODate[] {
  const monday = startOfWeek(date)
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i))
}

// ---- API datetimes --------------------------------------------------------

export const datePart = (dt: string): ISODate => dt.slice(0, 10)
export const timePart = (dt: string): string => dt.slice(11, 16)
export const combine = (date: ISODate, time: string): string => `${date}T${time}:00`

// ---- Display --------------------------------------------------------------

const fmt = (date: ISODate, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(undefined, opts).format(parseISODate(date)!)

/** "Tue, Dec 8" */
export const formatDay = (date: ISODate) =>
  fmt(date, { weekday: 'short', month: 'short', day: 'numeric' })

/** "Tuesday, December 8" */
export const formatLongDay = (date: ISODate) =>
  fmt(date, { weekday: 'long', month: 'long', day: 'numeric' })

export const formatWeekday = (date: ISODate) => fmt(date, { weekday: 'short' })
export const formatDayOfMonth = (date: ISODate) => fmt(date, { day: 'numeric' })

/** "Nov 30 – Dec 6, 2026" */
export function formatWeekRange(date: ISODate): string {
  const days = weekDays(date)
  const start = parseISODate(days[0])!
  const end = parseISODate(days[6])!
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).formatRange(start, end)
}

export const formatTimeRange = (startAt: string, endAt: string) =>
  `${timePart(startAt)}–${timePart(endAt)}`
