import {
  CLASS_ID,
  MON,
  STUDENTS,
  THU,
  TUE,
  WED,
  apiCreate,
  cardTitles,
  dialog,
  expect,
  field,
  fillForm,
  formSnapshot,
  livePanel,
  savedPanel,
  submitButton,
  test,
} from './fixtures'
import type { Locator } from '@playwright/test'

test.describe('README demo scenarios', () => {
  test('S-1 room conflict on save keeps every input', async ({ page }) => {
    await page.goto(`/schedule/new?date=${MON}`)
    const d = dialog(page)
    await fillForm(d, {
      course: 'Demo',
      chapter: 'Intro',
      start: '11:00',
      end: '12:30',
      room: 'B204',
      instructor: 'Mr. Okafor',
    })
    await expect(livePanel(page)).toContainText('1 conflict with this time')
    const before = await formSnapshot(d)
    await submitButton(d).click()

    const alert = savedPanel(page)
    await expect(alert).toBeVisible()
    await expect(alert.getByRole('heading', { level: 3 })).toHaveText('Not saved: 1 conflict')
    await expect(alert.locator('[data-type="room"] li')).toHaveText([
      /^B204 is already booked for Algebra I, 10:00–11:30\./,
    ])
    expect(await formSnapshot(d)).toEqual(before)
    expect(before.date).toBe(MON)
  })

  test('S-2 moving to the adjacent slot saves', async ({ page }) => {
    await page.goto(`/schedule/new?date=${MON}`)
    const d = dialog(page)
    await fillForm(d, {
      course: 'Demo',
      start: '11:00',
      end: '12:30',
      room: 'B204',
      instructor: 'Mr. Okafor',
    })
    await submitButton(d).click()
    await expect(savedPanel(page)).toBeVisible()

    await field.start(d).fill('11:30')
    await expect(savedPanel(page)).toHaveCount(0)
    // Live check settles with no conflicts.
    await page.waitForResponse((r) => r.url().includes('/api/classes/validate'))
    await expect(livePanel(page)).toHaveCount(0)

    const save = page.waitForResponse(
      (r) => r.url().endsWith('/api/classes') && r.request().method() === 'POST',
    )
    await submitButton(d).click()
    expect((await save).status()).toBe(201)
    await expect(page.getByText('Class added')).toBeVisible()
    await expect(d).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`/schedule\\?date=${MON}$`))
    await expect(cardTitles(page)).toHaveText([
      'English Literature',
      'Algebra I',
      'Demo',
      'World History',
    ])
  })

  test('S-3 three conflicts are shown live and on save', async ({ page }) => {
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
    await expect(livePanel(page)).toContainText('3 conflicts with this time')
    await submitButton(d).click()

    const alert = savedPanel(page)
    await expect(alert.getByRole('heading', { level: 3 })).toHaveText('Not saved: 3 conflicts')
    await expect(alert.locator('[data-type="instructor"] li')).toHaveCount(1)
    await expect(alert.locator('[data-type="instructor"] li')).toContainText(
      'Ms. Lin is already teaching Chemistry, 09:00–10:30.',
    )
    await expect(alert.locator('[data-type="student"] li')).toHaveText([
      /^Ava Chen is already enrolled in Chemistry, 09:00–10:30\./,
      /^Ben Carter is already enrolled in Chemistry, 09:00–10:30\./,
    ])
    await expect(alert.locator('[data-type="room"]')).toHaveCount(0)
    await expect(alert.getByRole('link', { name: 'Open Chemistry' })).toHaveCount(1)
  })

  test('S-4 capacity warning while picking, 409 on save', async ({ page }) => {
    await page.goto(`/schedule/new?date=${TUE}`)
    const d = dialog(page)
    await fillForm(d, {
      course: 'Demo',
      start: '15:00',
      end: '16:00',
      room: 'Lab 3',
      instructor: 'Prof. García',
      students: STUDENTS.slice(0, 8),
    })
    await expect(d.getByText(/students selected, but/)).toHaveCount(0)
    await fillForm(d, { students: STUDENTS.slice(8, 10) })
    await expect(
      d.getByText('10 students selected, but Lab 3 holds 8. Pick a bigger room or remove 2.'),
    ).toBeVisible()
    await submitButton(d).click()
    await expect(savedPanel(page).locator('[data-type="capacity"] li')).toHaveText(
      'Lab 3 holds 8; 10 students are enrolled (2 over).',
    )
  })

  test('S-5 editing only the chapter saves with no conflict panel', async ({ page }) => {
    let sawPanel = false
    page.on('response', async (r) => {
      if (r.url().includes('/api/classes/validate') && r.ok()) {
        const body = await r.json().catch(() => null)
        if (body?.conflicts?.length) sawPanel = true
      }
    })
    await page.goto(`/schedule?date=${WED}`)
    await page.getByRole('button', { name: /Biology/ }).click()
    const d = dialog(page)
    await expect(field.course(d)).toHaveValue('Biology')
    await field.chapter(d).fill('Ch. 3: Tissues')
    await page.waitForResponse((r) => r.url().includes('/api/classes/validate'))
    await expect(livePanel(page)).toHaveCount(0)
    await submitButton(d).click()
    await expect(page.getByText('Class updated')).toBeVisible()
    await expect(page.getByRole('button', { name: /Biology/ })).toContainText('Ch. 3: Tissues')
    expect(sawPanel).toBe(false)
  })

  test('S-6 capacity conflict on edit has no link to the class itself', async ({ page }) => {
    await page.goto(`/schedule?date=${WED}`)
    await page.getByRole('button', { name: /Physics/ }).click()
    const d = dialog(page)
    await expect(d.getByRole('checkbox', { checked: true })).toHaveCount(13)
    await fillForm(d, { room: 'B204' })
    await submitButton(d).click()
    const alert = savedPanel(page)
    await expect(alert.locator('[data-type="capacity"] li')).toHaveText(
      'B204 holds 12; 13 students are enrolled (1 over).',
    )
    await expect(alert.getByRole('link')).toHaveCount(0)
  })
})

test.describe('more conflict cases', () => {
  test('S-7 all four types at once, in order, count matches rows', async ({ page }) => {
    await page.goto(`/schedule/new?date=${MON}`)
    const d = dialog(page)
    await fillForm(d, {
      course: 'Everything',
      start: '10:00',
      end: '11:00',
      room: 'B204',
      instructor: 'Dr. Patel',
      students: STUDENTS.filter((s) => s !== 'Nora Ali'), // 13, incl. Chloe Nguyen
    })
    await submitButton(d).click()
    const alert = savedPanel(page)
    await expect(alert).toBeVisible()
    const groups = await alert
      .locator('[data-type]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-type')))
    expect(groups).toEqual(['room', 'instructor', 'student', 'capacity'])
    const rows = await alert.locator('li').count()
    await expect(alert.getByRole('heading', { level: 3 })).toHaveText(
      `Not saved: ${rows} conflicts`,
    )
    expect(rows).toBe(7)
    await expect(alert.locator('[data-type="student"] li').first()).toContainText('Chloe Nguyen')
  })

  test('S-8 the conflict link opens the other class on its day', async ({ page }) => {
    await page.goto(`/schedule/new?date=${TUE}`)
    const d = dialog(page)
    await fillForm(d, {
      course: 'Demo',
      start: '10:00',
      end: '11:00',
      room: 'A101',
      instructor: 'Ms. Lin',
      students: ['Ava Chen'],
    })
    await submitButton(d).click()
    await savedPanel(page).getByRole('link', { name: 'Open Chemistry' }).click()
    await expect(page).toHaveURL(new RegExp(`/schedule/${CLASS_ID.Chemistry}/edit\\?date=${TUE}$`))
    await expect(d.getByRole('heading', { name: 'Edit class' })).toBeVisible()
    await expect(field.course(d)).toHaveValue('Chemistry')
    await expect(field.start(d)).toHaveValue('09:00')
    await d.getByRole('button', { name: 'Close' }).click()
    await expect(page).toHaveURL(new RegExp(`/schedule\\?date=${TUE}$`))
  })

  test('S-9 the live check is debounced and shows a spinner', async ({ page }) => {
    await page.goto(`/schedule/new?date=${THU}`)
    const d = dialog(page)
    let calls = 0
    await page.route('**/api/classes/validate*', async (route) => {
      calls++
      await new Promise((r) => setTimeout(r, 800))
      await route.continue()
    })
    await fillForm(d, { course: 'Demo', room: 'A101', instructor: 'Dr. Patel' })
    await expect(d.getByText('Checking for conflicts…')).toBeVisible()
    await expect(d.getByText('Checking for conflicts…')).toHaveCount(0, { timeout: 5000 })
    calls = 0
    for (const t of ['13:00', '13:05', '13:10', '13:15', '13:20']) {
      await field.start(d).fill(t)
      await page.waitForTimeout(60)
    }
    await field.end(d).fill('14:00')
    await page.waitForTimeout(1600)
    expect(calls).toBe(1)
  })

  test('S-10 no live check while the form is incomplete', async ({ page }) => {
    let calls = 0
    page.on('request', (r) => {
      if (r.url().includes('/api/classes/validate')) calls++
    })
    await page.goto(`/schedule/new?date=${MON}`)
    const d = dialog(page)
    await fillForm(d, { course: 'Demo', start: '10:00', end: '11:00', instructor: 'Dr. Patel' })
    await page.waitForTimeout(1000)
    expect(calls).toBe(0)
  })

  test('S-11 editing after a 409 swaps the saved panel for the live one', async ({ page }) => {
    await page.goto(`/schedule/new?date=${MON}`)
    const d = dialog(page)
    await fillForm(d, {
      course: 'Demo',
      start: '11:00',
      end: '12:30',
      room: 'B204',
      instructor: 'Mr. Okafor',
    })
    await submitButton(d).click()
    await expect(savedPanel(page)).toBeVisible()
    await field.chapter(d).fill('anything')
    await expect(savedPanel(page)).toHaveCount(0)
    await expect(livePanel(page)).toContainText('1 conflict with this time')
  })

  test('S-12 shifting a class over its own old slot is not a conflict', async ({ page }) => {
    await page.goto(`/schedule/${CLASS_ID.Biology}/edit?date=${WED}`)
    const d = dialog(page)
    await expect(field.course(d)).toHaveValue('Biology')
    const validate = page.waitForRequest((r) => r.url().includes('/api/classes/validate'))
    await fillForm(d, { start: '12:45', end: '13:45' })
    expect((await validate).url()).toContain(`exclude_id=${CLASS_ID.Biology}`)
    await page.waitForTimeout(600)
    await expect(livePanel(page)).toHaveCount(0)
    await submitButton(d).click()
    await expect(page.getByText('Class updated')).toBeVisible()
  })

  test('S-13 two tabs racing for the same slot: the second gets a 409', async ({ page }) => {
    const pageB = await page.context().newPage()
    for (const p of [page, pageB]) await p.goto(`/schedule/new?date=${THU}`)
    await fillForm(dialog(page), {
      course: 'Tab A',
      start: '13:00',
      end: '14:00',
      room: 'A101',
      instructor: 'Dr. Patel',
    })
    await fillForm(dialog(pageB), {
      course: 'Tab B',
      start: '13:00',
      end: '14:00',
      room: 'A101',
      instructor: 'Mr. Okafor',
    })
    await expect(livePanel(pageB)).toHaveCount(0)
    await submitButton(dialog(page)).click()
    await expect(page.getByText('Class added')).toBeVisible()
    await submitButton(dialog(pageB)).click()
    await expect(savedPanel(pageB).locator('[data-type="room"] li')).toContainText(
      'A101 is already booked for Tab A, 13:00–14:00.',
    )
    await pageB.close()
  })

  test('S-14 adjacent boundary saves', async ({ page }) => {
    await page.goto(`/schedule/new?date=${MON}`)
    const d = dialog(page)
    await fillForm(d, {
      course: 'Warm-up',
      start: '09:45',
      end: '10:00',
      room: 'B204',
      instructor: 'Mr. Okafor',
    })
    await submitButton(d).click()
    await expect(page.getByText('Class added')).toBeVisible()
    await expect(cardTitles(page)).toContainText(['Warm-up'])
  })

  test('S-15 keyboard only: build S-3 and hear the conflicts', async ({ page, isMobile }) => {
    test.skip(isMobile, 'keyboard path checked on desktop')
    await page.goto(`/schedule?date=${TUE}`)
    // Reach "Add Class" with Tab only.
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Tab')
      const name = await page.evaluate(() => document.activeElement?.textContent?.trim())
      if (name === 'Add Class') break
    }
    await page.keyboard.press('Enter')
    const d = dialog(page)
    await expect(field.course(d)).toBeFocused()
    await page.keyboard.type('Keyboard demo')
    await page.keyboard.press('Tab') // chapter
    await page.keyboard.press('Tab') // date (prefilled with Tuesday)
    await expect(field.date(d)).toBeFocused()
    // Native date/time inputs have one Tab stop per segment (mm/dd/yyyy, hh:mm AM).
    const tabUntil = async (target: Locator) => {
      for (let i = 0; i < 6; i++) {
        if (await target.evaluate((el) => el === document.activeElement)) return
        await page.keyboard.press('Tab')
      }
      await expect(target).toBeFocused()
    }
    await tabUntil(field.start(d))
    await page.keyboard.type('1000AM')
    await page.keyboard.press('Tab')
    await tabUntil(field.end(d))
    await page.keyboard.type('1100AM')
    await page.keyboard.press('Tab')
    await tabUntil(field.room(d))
    await page.keyboard.type('A1')
    await page.keyboard.press('Tab') // instructor
    await page.keyboard.type('Ms')
    await page.keyboard.press('Tab') // student search
    await expect(field.search(d)).toBeFocused()
    await page.keyboard.press('Tab') // first checkbox: Ava Chen
    await page.keyboard.press('Space')
    await page.keyboard.press('Tab') // Ben Carter
    await page.keyboard.press('Space')
    await expect(field.start(d)).toHaveValue('10:00')
    await expect(field.end(d)).toHaveValue('11:00')
    await expect(field.room(d)).toHaveValue('1')
    await expect(field.instructor(d)).toHaveValue('3')
    await expect(d.getByRole('checkbox', { checked: true })).toHaveCount(2)
    await expect(livePanel(page)).toContainText('3 conflicts')

    let reached = false
    for (let i = 0; i < 25 && !reached; i++) {
      await page.keyboard.press('Tab')
      reached = await submitButton(d).evaluate((el) => el === document.activeElement)
    }
    expect(reached, 'the submit button is reachable by Tab').toBe(true)
    await page.keyboard.press('Enter')
    await expect(savedPanel(page)).toContainText('Not saved: 3 conflicts')
  })
})

test('S-x a class created through the API shows on the schedule', async ({ page }) => {
  await apiCreate(page, {
    course_name: 'From API',
    date: THU,
    start: '15:00',
    end: '16:00',
    room: 'A101',
    instructor: 'Dr. Patel',
  })
  await page.goto(`/schedule?date=${THU}`)
  await expect(cardTitles(page)).toHaveText(['Spanish I', 'From API'])
})

test('S-16 after a 409 the conflict panel is on screen (NEW-4)', async ({ page, isMobile }) => {
  test.fail(isMobile, 'NEW-4: on mobile the panel renders below the sticky footer, off screen')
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
  await submitButton(d).click()
  await expect(savedPanel(page)).toBeAttached()
  await expect(savedPanel(page).getByRole('heading', { level: 3 })).toBeInViewport({
    timeout: 2000,
  })
})
