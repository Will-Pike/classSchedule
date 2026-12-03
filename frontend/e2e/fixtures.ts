import { execFileSync } from 'node:child_process'
import { test as base, expect, type Locator, type Page } from '@playwright/test'
import { API_URL, BACKEND_DIR, E2E_DATABASE_URL, PYTHON } from './env'

// ---- Dates: the seed is relative to *this* week (Monday = today - weekday) ----

const pad = (n: number) => String(n).padStart(2, '0')
export const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export function plusDays(isoDate: string, n: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  return iso(new Date(y, m - 1, d + n))
}
const now = new Date()
export const TODAY = iso(now)
export const MON = plusDays(TODAY, -((now.getDay() + 6) % 7))
export const TUE = plusDays(MON, 1)
export const WED = plusDays(MON, 2)
export const THU = plusDays(MON, 3)
export const FRI = plusDays(MON, 4)
export const SAT = plusDays(MON, 5)
export const SUN = plusDays(MON, 6)
export const NEXT_MON = plusDays(MON, 7)
export const TODAY_IS_WEEKEND = now.getDay() === 0 || now.getDay() === 6

// ---- Seed reference data (ids follow the insert order in backend/db/seed.py) ----

export const ROOM_LABEL = {
  A101: 'A101 (30 seats)',
  B204: 'B204 (12 seats)',
  'Lab 3': 'Lab 3 (8 seats)',
  Auditorium: 'Auditorium (100 seats)',
} as const
export const ROOM_ID = { A101: 1, B204: 2, 'Lab 3': 3, Auditorium: 4 } as const
export const INSTRUCTOR_ID = {
  'Dr. Patel': 1,
  'Mr. Okafor': 2,
  'Ms. Lin': 3,
  'Prof. García': 4,
} as const
export const STUDENTS = [
  'Ava Chen',
  'Ben Carter',
  'Chloe Nguyen',
  'Diego Ramos',
  'Ella Johnson',
  'Farah Khan',
  'Gabe Wilson',
  'Hana Sato',
  'Isaac Brown',
  'Jade Kim',
  'Kofi Mensah',
  'Lena Fischer',
  'Marco Rossi',
  'Nora Ali',
] as const
export const CLASS_ID = {
  'English Literature': 1,
  'Algebra I': 2,
  'World History': 3,
  Chemistry: 4,
  Geometry: 5,
  'Computer Science': 6,
  Biology: 7,
  Physics: 8,
  'Spanish I': 9,
  'Art & Design': 10,
} as const

export function reseed(): void {
  const db = new URL(E2E_DATABASE_URL).pathname.slice(1)
  if (!db.includes('e2e')) throw new Error(`Refusing to reseed non-e2e database "${db}"`)
  execFileSync(PYTHON, ['-m', 'db.seed'], {
    cwd: BACKEND_DIR,
    env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL },
    stdio: 'pipe',
  })
}

// ---- Fixtures ---------------------------------------------------------------

interface Fixtures {
  /** Console errors / page errors matching these are tolerated by the guard. */
  allowConsole: RegExp[]
  isMobile: boolean
  _guard: void
}

export const test = base.extend<Fixtures>({
  allowConsole: [[], { option: true }],
  isMobile: async ({ viewport }, provide) => provide((viewport?.width ?? 1440) < 600),
  _guard: [
    async ({ page, allowConsole }, provide) => {
      reseed()
      const problems: string[] = []
      page.on('console', (m) => {
        // Failed HTTP responses are expected in many tests (400/404/409/500).
        if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) {
          problems.push(`console.error: ${m.text()}`)
        }
      })
      page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
      await provide()
      const unexpected = problems.filter((p) => !allowConsole.some((re) => re.test(p)))
      expect(unexpected, 'unexpected console errors').toEqual([])
    },
    { auto: true },
  ],
})
export { expect }

// ---- Page helpers -----------------------------------------------------------

export const dayCards = (page: Page) =>
  page.locator('section[aria-labelledby="day-heading"] ul:not([aria-busy]) > li > button')
export const cardTitles = (page: Page) => dayCards(page).locator('h3')
export const card = (page: Page, course: string) =>
  dayCards(page).filter({ has: page.getByRole('heading', { name: course, exact: true }) })
export const dialog = (page: Page) => page.getByRole('dialog')
export const weekNav = (page: Page) => page.getByRole('navigation', { name: 'Week' })

export async function openAdd(page: Page, isMobile: boolean) {
  if (isMobile) await page.getByRole('button', { name: 'Add class', exact: true }).click()
  else await page.getByRole('button', { name: 'Add Class', exact: true }).click()
  await expect(dialog(page)).toBeVisible()
}

export interface FormInput {
  course?: string
  chapter?: string
  date?: string
  start?: string
  end?: string
  room?: keyof typeof ROOM_LABEL
  instructor?: keyof typeof INSTRUCTOR_ID
  students?: readonly string[]
}

export const field = {
  course: (d: Locator) => d.getByLabel('Course', { exact: true }),
  chapter: (d: Locator) => d.getByLabel('Chapter / topic'),
  date: (d: Locator) => d.getByLabel('Date', { exact: true }),
  start: (d: Locator) => d.getByLabel('Start', { exact: true }),
  end: (d: Locator) => d.getByLabel('End', { exact: true }),
  room: (d: Locator) => d.getByLabel('Room', { exact: true }),
  instructor: (d: Locator) => d.getByLabel('Instructor', { exact: true }),
  search: (d: Locator) => d.getByRole('searchbox', { name: 'Students' }),
  student: (d: Locator, name: string) => d.getByRole('checkbox', { name, exact: true }),
}

export async function fillForm(d: Locator, v: FormInput) {
  if (v.course !== undefined) await field.course(d).fill(v.course)
  if (v.chapter !== undefined) await field.chapter(d).fill(v.chapter)
  if (v.date !== undefined) await field.date(d).fill(v.date)
  if (v.start !== undefined) await field.start(d).fill(v.start)
  if (v.end !== undefined) await field.end(d).fill(v.end)
  if (v.room !== undefined) await field.room(d).selectOption({ label: ROOM_LABEL[v.room] })
  if (v.instructor !== undefined) await field.instructor(d).selectOption({ label: v.instructor })
  for (const s of v.students ?? []) await field.student(d, s).check()
}

export const submitButton = (d: Locator) =>
  d.getByRole('button', { name: /^(Add class|Save changes|Saving…)$/ })
export const savedPanel = (page: Page) => page.getByRole('alert').filter({ hasText: 'Not saved' })
export const livePanel = (page: Page) =>
  page.getByRole('status').filter({ hasText: /conflicts? with this time/ })

/** Create a class straight through the API (bypassing the UI). */
export async function apiCreate(
  page: Page,
  body: {
    course_name: string
    date: string
    start: string
    end: string
    room: keyof typeof ROOM_ID
    instructor: keyof typeof INSTRUCTOR_ID
    student_ids?: number[]
  },
) {
  const r = await page.request.post(`${API_URL}/api/classes`, {
    data: {
      course_name: body.course_name,
      chapter: '',
      room_id: ROOM_ID[body.room],
      instructor_id: INSTRUCTOR_ID[body.instructor],
      start_at: `${body.date}T${body.start}:00`,
      end_at: `${body.date}T${body.end}:00`,
      student_ids: body.student_ids ?? [],
    },
  })
  expect(r.status(), await r.text()).toBe(201)
  return (await r.json()) as { id: number }
}

/** Snapshot every input's value in the form (to prove nothing was lost). */
export async function formSnapshot(d: Locator) {
  return {
    course: await field.course(d).inputValue(),
    chapter: await field.chapter(d).inputValue(),
    date: await field.date(d).inputValue(),
    start: await field.start(d).inputValue(),
    end: await field.end(d).inputValue(),
    room: await field.room(d).inputValue(),
    instructor: await field.instructor(d).inputValue(),
    checked: await d.getByRole('checkbox', { checked: true }).count(),
  }
}
