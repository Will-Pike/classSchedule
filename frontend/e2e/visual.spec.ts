import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import {
  MON,
  NEXT_MON,
  STUDENTS,
  THU,
  TUE,
  apiCreate,
  dayCards,
  dialog,
  expect,
  fillForm,
  savedPanel,
  submitButton,
  test,
} from './fixtures'

/** Review screenshots (§5.5), compared by eye with docs/screenshots/. */
const SHOTS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'docs',
  'review',
  'screenshots',
)
const shot = (page: Page, name: string) =>
  page.screenshot({ path: path.join(SHOTS, `${name}-${test.info().project.name}.png`) })

const noHorizontalScroll = async (page: Page) => {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth)
}

test('V-1 schedule, empty day, form, conflicts, capacity and error screenshots', async ({
  page,
}) => {
  await page.goto(`/schedule?date=${MON}`)
  await expect(dayCards(page)).toHaveCount(3)
  await noHorizontalScroll(page)
  await shot(page, 'schedule')

  await page.goto(`/schedule?date=${NEXT_MON}`)
  await expect(page.getByText(/^No classes on /)).toBeVisible()
  await noHorizontalScroll(page)
  await shot(page, 'empty')

  await page.goto(`/schedule/new?date=${TUE}`)
  const d = dialog(page)
  await fillForm(d, {
    course: 'Demo',
    start: '10:00',
    end: '11:00',
    room: 'A101',
    instructor: 'Ms. Lin',
    students: ['Ava Chen', 'Ben Carter'],
  })
  await expect(page.getByRole('status').filter({ hasText: '3 conflicts' })).toBeVisible()
  await shot(page, 'form-live')
  await submitButton(d).click()
  await expect(savedPanel(page)).toBeVisible()
  await savedPanel(page).scrollIntoViewIfNeeded()
  await noHorizontalScroll(page)
  await shot(page, 'conflict-s3')

  await page.goto(`/schedule/new?date=${TUE}`)
  await fillForm(d, {
    course: 'Demo',
    start: '15:00',
    end: '16:00',
    room: 'Lab 3',
    instructor: 'Prof. García',
    students: STUDENTS.slice(0, 10),
  })
  await submitButton(d).click()
  await expect(savedPanel(page)).toContainText('Lab 3 holds 8')
  await savedPanel(page).scrollIntoViewIfNeeded()
  await shot(page, 'capacity-s4')

  await page.route('**/api/classes?*', (route) =>
    route.fulfill({
      status: 500,
      json: { error: 'internal_error', message: 'Something went wrong. Please try again.' },
    }),
  )
  await page.goto(`/schedule?date=${MON}`)
  await expect(page.getByRole('alert')).toBeVisible()
  await shot(page, 'error')
})

test('V-2 at 375px the FAB does not cover the last card once scrolled', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'the FAB is mobile-only')
  for (let h = 11; h <= 17; h++) {
    await apiCreate(page, {
      course_name: `Extra ${h}`,
      date: THU,
      start: `${h}:00`,
      end: `${h}:30`,
      room: 'Auditorium',
      instructor: 'Prof. García',
    })
  }
  await page.goto(`/schedule?date=${THU}`)
  await expect(dayCards(page)).toHaveCount(8)
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await page.waitForTimeout(200)
  const fab = (await page.getByRole('button', { name: 'Add class', exact: true }).boundingBox())!
  const last = (await dayCards(page).last().locator('dl').boundingBox())!
  await shot(page, 'fab-scrolled')
  const overlaps =
    fab.x < last.x + last.width &&
    fab.x + fab.width > last.x &&
    fab.y < last.y + last.height &&
    fab.y + fab.height > last.y
  expect(overlaps, `FAB ${JSON.stringify(fab)} vs last card meta ${JSON.stringify(last)}`).toBe(
    false,
  )
  await noHorizontalScroll(page)
})

test('V-3 the week strip is usable at 375px', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'mobile check')
  await page.goto(`/schedule?date=${MON}`)
  const days = page.getByRole('navigation', { name: 'Week' }).locator('li button')
  await expect(days).toHaveCount(7)
  for (const b of await days.all()) {
    const box = (await b.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(375)
    expect(box.height).toBeGreaterThanOrEqual(44) // touch target
  }
})

test('V-4 200% zoom at 1440 (720px CSS width) reflows without horizontal scroll', async ({
  browser,
}) => {
  test.skip(test.info().project.name !== 'desktop', 'one zoom check is enough')
  const ctx = await browser.newContext({
    viewport: { width: 720, height: 450 },
    deviceScaleFactor: 2,
    locale: 'en-US',
  })
  const page = await ctx.newPage()
  await page.goto(`http://localhost:5173/schedule?date=${MON}`)
  await expect(dayCards(page)).toHaveCount(3)
  await noHorizontalScroll(page)
  await page.screenshot({ path: path.join(SHOTS, 'zoom200-schedule.png') })
  await page.goto(`http://localhost:5173/schedule/new?date=${TUE}`)
  const d = dialog(page)
  await fillForm(d, { course: 'Zoom', room: 'A101', instructor: 'Dr. Patel' })
  await submitButton(d).scrollIntoViewIfNeeded()
  await expect(submitButton(d)).toBeInViewport()
  await noHorizontalScroll(page)
  await page.screenshot({ path: path.join(SHOTS, 'zoom200-form.png') })
  await ctx.close()
})
