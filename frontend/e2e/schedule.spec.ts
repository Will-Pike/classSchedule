import {
  FRI,
  MON,
  NEXT_MON,
  SAT,
  SUN,
  THU,
  TODAY,
  TODAY_IS_WEEKEND,
  TUE,
  WED,
  apiCreate,
  card,
  cardTitles,
  dayCards,
  expect,
  plusDays,
  test,
  weekNav,
} from './fixtures'
import type { Page } from '@playwright/test'

const selectedDay = (page: Page) => weekNav(page).locator('button[aria-pressed="true"]')
const longDay = (page: Page, d: string) =>
  page.evaluate(
    (iso) =>
      new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(
        new Date(`${iso}T12:00:00`),
      ),
    d,
  )
const heading = (page: Page) => page.locator('#day-heading')

test('U-1 / redirects to /schedule with today selected and the right week label', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/schedule$/)
  await expect(selectedDay(page)).toHaveAccessibleName(new RegExp(`^${await longDay(page, TODAY)}`))
  const label = await page.evaluate(
    ([a, b]) =>
      new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).formatRange(new Date(`${a}T12:00:00`), new Date(`${b}T12:00:00`)),
    [MON, SUN],
  )
  await expect(weekNav(page).getByText(label)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Today' })).toBeDisabled()
})

test('U-2 Monday lists its three classes in time order with full details', async ({ page }) => {
  await page.goto(`/schedule?date=${MON}`)
  await expect(cardTitles(page)).toHaveText(['English Literature', 'Algebra I', 'World History'])
  await expect(heading(page)).toContainText('3 classes')
  const algebra = card(page, 'Algebra I')
  for (const text of ['10:00–11:30', 'Ch. 3: Linear equations', 'B204', 'Dr. Patel', '4/12']) {
    await expect(algebra).toContainText(text)
  }
})

test('U-3 clicking Tuesday updates the URL and the list', async ({ page }) => {
  await page.goto(`/schedule?date=${MON}`)
  await weekNav(page)
    .getByRole('button', { name: new RegExp(`^${await longDay(page, TUE)}`) })
    .click()
  await expect(page).toHaveURL(new RegExp(`\\?date=${TUE}$`))
  await expect(cardTitles(page)).toHaveText(['Chemistry', 'Geometry', 'Computer Science'])
})

test('U-4 / U-5 prev, next and Today, then Back and Forward', async ({ page }) => {
  await page.goto(`/schedule?date=${WED}`)
  await page.getByRole('button', { name: 'Next week' }).click()
  await expect(page).toHaveURL(new RegExp(`\\?date=${plusDays(WED, 7)}$`))
  await expect(selectedDay(page)).toHaveAccessibleName(
    new RegExp(`^${await longDay(page, plusDays(WED, 7))}`),
  )
  await page.getByRole('button', { name: 'Previous week' }).click()
  await page.getByRole('button', { name: 'Previous week' }).click()
  await expect(page).toHaveURL(new RegExp(`\\?date=${plusDays(WED, -7)}$`))
  await page.getByRole('button', { name: 'Today' }).click()
  await expect(page).toHaveURL(new RegExp(`\\?date=${TODAY}$`))
  await expect(page.getByRole('button', { name: 'Today' })).toBeDisabled()

  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`\\?date=${plusDays(WED, -7)}$`))
  // History: WED, WED+7, WED, WED-7, TODAY
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`\\?date=${WED}$`))
  await page.goForward()
  await expect(page).toHaveURL(new RegExp(`\\?date=${plusDays(WED, -7)}$`))
  await expect(heading(page)).toContainText(await longDay(page, plusDays(WED, -7)))
})

test('U-6 reload keeps the selected day', async ({ page }) => {
  await page.goto(`/schedule?date=${WED}`)
  await page.reload()
  await expect(cardTitles(page)).toHaveText(['Biology', 'Physics'])
})

test('U-7 an empty day shows the empty state with an Add button', async ({ page }) => {
  await page.goto(`/schedule?date=${NEXT_MON}`)
  const empty = page.getByText(/^No classes on /)
  await expect(empty).toBeVisible()
  await expect(empty.locator('..').getByRole('button', { name: 'Add Class' })).toBeVisible()
  await expect(heading(page)).toContainText('0 classes')
})

test('U-8 dots mark the days that have classes', async ({ page }) => {
  await page.goto(`/schedule?date=${MON}`)
  const expectDot = async (d: string, has: boolean) => {
    const name = await longDay(page, d)
    await expect(
      weekNav(page).getByRole('button', {
        name: `${name}${has ? ', has classes' : ''}`,
        exact: true,
      }),
    ).toBeVisible()
  }
  for (const d of [MON, TUE, WED, THU, FRI]) await expectDot(d, true)
  for (const d of [SAT, SUN]) await expectDot(d, TODAY_IS_WEEKEND && d === TODAY)
})

for (const bad of ['garbage', '2026-02-30', '0001-01-01', '0100-01-01']) {
  test(`U-9 ?date=${bad} falls back to today`, async ({ page }) => {
    await page.goto(`/schedule?date=${bad}`)
    await expect(heading(page)).toContainText(await longDay(page, TODAY))
    await expect(selectedDay(page)).toHaveAccessibleName(
      new RegExp(`^${await longDay(page, TODAY)}`),
    )
  })
}

test('U-10 ?date=9999-12-31 then Next week does not blank the page (H-5/H-6)', async ({ page }) => {
  await page.goto('/schedule?date=9999-12-31')
  await expect(page.getByRole('heading', { name: 'Class Schedule' })).toBeVisible()
  await page.getByRole('button', { name: 'Next week' }).click()
  await expect(page.getByRole('heading', { name: 'Class Schedule' })).toBeVisible()
  // Recorded: Next week lands on today (the out-of-range date is rejected).
  await expect(heading(page)).toContainText(await longDay(page, TODAY))
})

test('U-10b the week of 9999-12-31 shows wrong labels and an API error (H-6 detail)', async ({
  page,
}) => {
  await page.goto('/schedule?date=9999-12-31')
  // The week runs into year 10000: those days can't be parsed back and render as 1970 dates.
  const labels = await weekNav(page)
    .locator('li button')
    .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
  expect(labels.slice(0, 5)).toEqual([
    'Monday, December 27',
    'Tuesday, December 28',
    'Wednesday, December 29',
    'Thursday, December 30',
    'Friday, December 31',
  ])
  // Year-10000 days can't be parsed, so Intl formats `null`, i.e. the 1970 epoch in local time.
  const epoch = await page.evaluate(() =>
    new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(
      0,
    ),
  )
  expect(labels.slice(5)).toEqual([epoch, epoch])
  await expect(page.getByRole('alert')).toContainText(
    "Couldn't load classes. Some fields are invalid.",
  )
})

test('U-11 a slow load shows the skeleton, then the cards', async ({ page }) => {
  await page.route('**/api/classes?*', async (route) => {
    await new Promise((r) => setTimeout(r, 1200))
    await route.continue()
  })
  await page.goto(`/schedule?date=${MON}`)
  await expect(page.getByRole('list', { name: 'Loading classes' })).toBeVisible()
  await expect(dayCards(page)).toHaveCount(3, { timeout: 5000 })
  await expect(page.getByRole('list', { name: 'Loading classes' })).toHaveCount(0)
})

test('U-12 a 500 shows the error banner, and Retry recovers', async ({ page }) => {
  await page.route('**/api/classes?*', (route) =>
    route.fulfill({
      status: 500,
      json: { error: 'internal_error', message: 'Something went wrong. Please try again.' },
    }),
  )
  await page.goto(`/schedule?date=${MON}`)
  await expect(page.getByRole('alert')).toContainText(
    "Couldn't load classes. Something went wrong. Please try again.",
  )
  await page.unroute('**/api/classes?*')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(dayCards(page)).toHaveCount(3)
})

test('U-13 a network failure says the server is unreachable', async ({ page }) => {
  await page.route('**/api/classes?*', (route) => route.abort('connectionrefused'))
  await page.goto(`/schedule?date=${MON}`)
  await expect(page.getByRole('alert')).toContainText(
    "Couldn't load classes. Can't reach the server. Check that the API is running.",
    { timeout: 8000 },
  )
})

test('U-13b a proxy 500 with no JSON body shows "Request failed (500)." (H-8)', async ({
  page,
}) => {
  // What the Vite proxy returns when the API process is down (see FINDINGS for the live check).
  await page.route('**/api/classes?*', (route) => route.fulfill({ status: 500, body: '' }))
  await page.goto(`/schedule?date=${MON}`)
  await expect(page.getByRole('alert')).toContainText(
    "Couldn't load classes. Request failed (500).",
    {
      timeout: 8000,
    },
  )
})

test('U-14 "full" styling only when enrolled >= capacity', async ({ page }) => {
  await apiCreate(page, {
    course_name: 'Packed Lab',
    date: THU,
    start: '13:00',
    end: '14:00',
    room: 'Lab 3',
    instructor: 'Dr. Patel',
    student_ids: [1, 2, 3, 4, 5, 6, 7, 8],
  })
  await page.goto(`/schedule?date=${THU}`)
  await expect(card(page, 'Packed Lab').locator('[class*="full"]')).toHaveText(/8\/8/)
  await expect(card(page, 'Spanish I').locator('[class*="full"]')).toHaveCount(0)
  await page.goto(`/schedule?date=${WED}`)
  await expect(card(page, 'Physics')).toContainText('13/30')
  await expect(card(page, 'Physics').locator('[class*="full"]')).toHaveCount(0)
})

test('U-15 markup in a course name is rendered as text', async ({ page }) => {
  let dialogs = 0
  page.on('dialog', (d) => {
    dialogs++
    void d.dismiss()
  })
  const evil = '<img src=x onerror=alert(1)>'
  await apiCreate(page, {
    course_name: evil,
    date: THU,
    start: '13:00',
    end: '14:00',
    room: 'A101',
    instructor: 'Dr. Patel',
  })
  await page.goto(`/schedule?date=${THU}`)
  await expect(cardTitles(page)).toContainText([evil])
  await expect(page.locator('img[src="x"]')).toHaveCount(0)
  await page.waitForTimeout(300)
  expect(dialogs).toBe(0)
})

test('U-16 a 120-character unbroken course name does not overflow at 375px (NEW-3)', async ({
  page,
}) => {
  test.fail(true, 'NEW-3: long unbroken titles overflow the card and the page scrolls sideways')
  await apiCreate(page, {
    course_name: 'Pneumonoultramicroscopicsilicovolcanoconiosis'.repeat(3).slice(0, 120),
    date: THU,
    start: '13:00',
    end: '14:00',
    room: 'A101',
    instructor: 'Dr. Patel',
  })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(`/schedule?date=${THU}`)
  await expect(dayCards(page)).toHaveCount(2)
  const { scrollWidth, cardRight } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    cardRight: Math.max(
      ...[...document.querySelectorAll('section[aria-labelledby="day-heading"] li button')].map(
        (b) => b.getBoundingClientRect().right,
      ),
    ),
  }))
  expect(scrollWidth).toBeLessThanOrEqual(375)
  expect(cardRight).toBeLessThanOrEqual(375)
})
