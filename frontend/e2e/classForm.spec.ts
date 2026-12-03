import { API_URL } from './env'
import {
  CLASS_ID,
  FRI,
  MON,
  STUDENTS,
  THU,
  TUE,
  WED,
  card,
  cardTitles,
  dialog,
  expect,
  field,
  fillForm,
  formSnapshot,
  openAdd,
  savedPanel,
  submitButton,
  test,
} from './fixtures'

const SEEDED = [
  ['English Literature', MON], ['Algebra I', MON], ['World History', MON],
  ['Chemistry', TUE], ['Geometry', TUE], ['Computer Science', TUE],
  ['Biology', WED], ['Physics', WED], ['Spanish I', THU], ['Art & Design', FRI],
] as const // prettier-ignore

const isSave = (method: string) => (r: { url(): string; method(): string }) =>
  /\/api\/classes(\/\d+)?$/.test(new URL(r.url()).pathname) && r.method() === method

test('F-1 Add opens the form with focus on Course and sensible defaults', async ({
  page,
  isMobile,
}) => {
  await page.goto(`/schedule?date=${THU}`)
  await openAdd(page, isMobile)
  const d = dialog(page)
  await expect(d.getByRole('heading', { name: 'Add class' })).toBeVisible()
  await expect(field.course(d)).toBeFocused()
  await expect(field.date(d)).toHaveValue(THU)
  await expect(field.start(d)).toHaveValue('09:00')
  await expect(field.end(d)).toHaveValue('10:00')
  await expect(page).toHaveURL(new RegExp(`/schedule/new\\?date=${THU}$`))
  const box = (await d.boundingBox())!
  if (isMobile) {
    expect(box.width).toBe(375) // full screen
  } else {
    expect(box.width).toBeLessThan(1000) // centered modal
  }
})

test('F-2 clicking a card opens a prefilled edit form', async ({ page }) => {
  await page.goto(`/schedule?date=${WED}`)
  await card(page, 'Physics').click()
  const d = dialog(page)
  await expect(d.getByRole('heading', { name: 'Edit class' })).toBeVisible()
  expect(await formSnapshot(d)).toEqual({
    course: 'Physics',
    chapter: 'Ch. 7: Momentum',
    date: WED,
    start: '14:00',
    end: '15:00',
    room: '1',
    instructor: '1',
    checked: 13,
  })
  await expect(field.student(d, 'Nora Ali')).not.toBeChecked()
  await expect(d.getByRole('button', { name: 'Delete' })).toBeVisible()
})

test('F-3 submitting empty shows errors, focuses Course, sends nothing', async ({ page }) => {
  let posts = 0
  page.on('request', (r) => isSave('POST')(r) && posts++)
  await page.goto(`/schedule/new?date=${THU}`)
  const d = dialog(page)
  await field.end(d).focus() // move focus away first
  await submitButton(d).click()
  await expect(d.getByText('Course is required.')).toBeVisible()
  await expect(d.getByText('Pick a room.')).toBeVisible()
  await expect(d.getByText('Pick an instructor.')).toBeVisible()
  await expect(field.course(d)).toBeFocused()
  await expect(field.course(d)).toHaveAttribute('aria-invalid', 'true')
  await page.waitForTimeout(500)
  expect(posts).toBe(0)
})

test('F-4 end must be after start', async ({ page }) => {
  await page.goto(`/schedule/new?date=${THU}`)
  const d = dialog(page)
  await fillForm(d, { start: '11:00', end: '11:00' })
  await expect(d.getByText('End time must be after start time.')).toBeVisible()
  await fillForm(d, { end: '09:30' })
  await expect(d.getByText('End time must be after start time.')).toBeVisible()
  await fillForm(d, { end: '11:05' })
  await expect(d.getByText('End time must be after start time.')).toHaveCount(0)
})

test('F-4b moving only Start past End shows no error until submit (nit)', async ({ page }) => {
  // The end-time error belongs to End, and client errors show only once that
  // field has changed (or after a submit). Recorded behaviour, see FINDINGS.
  await page.goto(`/schedule/new?date=${THU}`)
  const d = dialog(page)
  await fillForm(d, { course: 'Late', room: 'A101', instructor: 'Dr. Patel', start: '10:30' })
  await page.waitForTimeout(300)
  await expect(d.getByText('End time must be after start time.')).toHaveCount(0)
  await submitButton(d).click()
  await expect(d.getByText('End time must be after start time.')).toBeVisible()
})

test('F-5 a 201-character course shows the server 400 on the Course field', async ({ page }) => {
  await page.goto(`/schedule/new?date=${THU}`)
  const d = dialog(page)
  await fillForm(d, { course: 'x'.repeat(201), room: 'A101', instructor: 'Dr. Patel' })
  await submitButton(d).click()
  await expect(d.locator('#f-course_name-error')).toHaveText(/at most 200 characters/)
  await expect(d.getByRole('alert').filter({ hasText: 'Some fields are invalid.' })).toBeVisible()
  await expect(field.course(d)).toHaveValue('x'.repeat(201))
})

test('F-6 capacity hint and warning while picking students', async ({ page }) => {
  await page.goto(`/schedule/new?date=${THU}`)
  const d = dialog(page)
  await fillForm(d, { room: 'Lab 3', students: STUDENTS.slice(0, 9) })
  await expect(d.getByText('9 / 8 seats in Lab 3')).toBeVisible()
  await expect(d.getByText(/Pick a bigger room or remove 1\./)).toBeVisible()
})

test('F-7 student search filters, says when nothing matches, Clear resets', async ({ page }) => {
  await page.goto(`/schedule/new?date=${THU}`)
  const d = dialog(page)
  await fillForm(d, { students: ['Ava Chen', 'Ben Carter'] })
  await field.search(d).fill('ch')
  const names = await d
    .getByRole('checkbox')
    .evaluateAll((els) => els.map((e) => e.parentElement?.textContent?.trim()))
  expect(names).toEqual(['Ava Chen', 'Chloe Nguyen', 'Lena Fischer'])
  await field.search(d).fill('zzz')
  await expect(d.getByText('No students match “zzz”.')).toBeVisible()
  await d.getByRole('button', { name: 'Clear (2)' }).click()
  await field.search(d).fill('')
  await expect(d.getByRole('checkbox', { checked: true })).toHaveCount(0)
  await expect(d.getByRole('button', { name: /^Clear/ })).toHaveCount(0)
})

test('F-8 a slow save shows Saving…, disables the button and is not sent twice', async ({
  page,
}) => {
  let posts = 0
  await page.route('**/api/classes', async (route) => {
    if (route.request().method() === 'POST') {
      posts++
      await new Promise((r) => setTimeout(r, 1500))
    }
    await route.continue()
  })
  await page.goto(`/schedule/new?date=${THU}`)
  const d = dialog(page)
  await fillForm(d, { course: 'Slow', start: '13:00', end: '14:00', room: 'A101',
    instructor: 'Dr. Patel' }) // prettier-ignore
  await submitButton(d).click()
  await expect(submitButton(d)).toHaveText('Saving…')
  await expect(submitButton(d)).toBeDisabled()
  await field.course(d).press('Enter')
  await field.course(d).press('Enter')
  await expect(page.getByText('Class added')).toBeVisible({ timeout: 5000 })
  expect(posts).toBe(1)
})

test('F-9 a successful create moves the view to the class date', async ({ page }) => {
  await page.goto(`/schedule/new?date=${TUE}`)
  const d = dialog(page)
  await fillForm(d, { course: 'Thursday thing', date: THU, start: '15:00', end: '16:00',
    room: 'B204', instructor: 'Ms. Lin' }) // prettier-ignore
  await submitButton(d).click()
  await expect(page.getByText('Class added')).toBeVisible()
  await expect(d).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/schedule\\?date=${THU}$`))
  await expect(cardTitles(page)).toHaveText(['Spanish I', 'Thursday thing'])
})

test('F-10 a successful edit updates the card', async ({ page }) => {
  await page.goto(`/schedule?date=${TUE}`)
  await card(page, 'Geometry').click()
  const d = dialog(page)
  await fillForm(d, { course: 'Geometry II', end: '12:15' })
  await submitButton(d).click()
  await expect(page.getByText('Class updated')).toBeVisible()
  await expect(card(page, 'Geometry II')).toContainText('11:00–12:15')
})

test('F-11 cancelling the delete confirm does nothing', async ({ page }) => {
  let deletes = 0
  page.on('request', (r) => r.method() === 'DELETE' && deletes++)
  page.once('dialog', (dlg) => dlg.dismiss())
  await page.goto(`/schedule?date=${TUE}`)
  await card(page, 'Geometry').click()
  await dialog(page).getByRole('button', { name: 'Delete' }).click()
  await page.waitForTimeout(300)
  await expect(dialog(page)).toBeVisible()
  expect(deletes).toBe(0)
})

test('F-12 accepting the delete confirm closes the form with a toast (NEW-1)', async ({ page }) => {
  test.fail(true, 'NEW-1: ~58% of deletes leave the form open on "This class no longer exists."')
  let message = ''
  page.on('dialog', (dlg) => {
    message = dlg.message()
    void dlg.accept()
  })
  // Delete all ten seeded classes; the race shows up on about half of them.
  const outcomes: string[] = []
  for (const [course, day] of SEEDED) {
    await page.goto(`/schedule?date=${day}`)
    await card(page, course).click()
    await dialog(page).getByRole('button', { name: 'Delete' }).click()
    // The delete itself always succeeds:
    await expect
      .poll(async () =>
        (await page.request.get(`${API_URL}/api/classes/${CLASS_ID[course]}`)).status(),
      )
      .toBe(404)
    await page.waitForTimeout(800)
    const ok =
      (await page.getByText('Class deleted').isVisible()) && !(await dialog(page).isVisible())
    outcomes.push(ok ? 'ok' : 'stuck')
    expect(message).toBe(`Delete “${course}”? This can't be undone.`)
  }
  test.info().annotations.push({ type: 'outcomes', description: outcomes.join(',') })
  expect(outcomes.filter((o) => o === 'stuck')).toEqual([])
})

for (const how of ['Escape', 'Close button', 'backdrop'] as const) {
  test(`F-13 ${how} closes the form, returns focus, and loses typed data (H-10)`, async ({
    page,
    isMobile,
  }) => {
    test.skip(how === 'backdrop' && isMobile, 'the form is full screen on mobile')
    await page.goto(`/schedule?date=${TUE}`)
    const opener = card(page, 'Geometry')
    await opener.click()
    const d = dialog(page)
    await field.chapter(d).fill('typed but not saved')
    if (how === 'Escape') await page.keyboard.press('Escape')
    if (how === 'Close button') await d.getByRole('button', { name: 'Close' }).click()
    if (how === 'backdrop') await page.mouse.click(10, 10)
    await expect(d).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`/schedule\\?date=${TUE}$`))
    await expect(opener).toBeFocused()
    // H-10: no "discard changes?" prompt; the typed text is gone.
    await opener.click()
    await expect(field.chapter(d)).toHaveValue('Ch. 2: Triangles')
  })
}

test('F-14 Tab never leaves the open dialog (H-9)', async ({ page }) => {
  test.fail(true, 'H-9: the modal has no focus trap')
  await page.goto(`/schedule/${CLASS_ID.Geometry}/edit?date=${TUE}`)
  await expect(field.course(dialog(page))).toBeFocused()
  const escaped: string[] = []
  // Shift+Tab from the first field, then Tab forward past the last control.
  for (const key of [...Array(3).fill('Shift+Tab'), ...Array(70).fill('Tab')]) {
    await page.keyboard.press(key)
    const inside = await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))
    if (!inside) {
      escaped.push(await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80) ?? ''))
    }
  }
  expect(escaped).toEqual([])
})

test('F-15 an unknown class id says it no longer exists, with no Retry', async ({ page }) => {
  await page.goto(`/schedule/999999/edit?date=${TUE}`)
  const d = dialog(page)
  await expect(d.getByRole('alert')).toHaveText('This class no longer exists.')
  await expect(d.getByRole('button', { name: 'Retry' })).toHaveCount(0)
})

test('F-16 a non-numeric class id says not found (H-7)', async ({ page }) => {
  test.fail(true, 'H-7: /schedule/abc/edit asks GET /api/classes/NaN -> 400 -> retryable error')
  await page.goto(`/schedule/abc/edit?date=${TUE}`)
  const d = dialog(page)
  await expect(d.getByRole('alert')).toBeVisible()
  await expect(d.getByRole('alert')).toContainText(/no longer exists|not found/i, { timeout: 2000 })
  await expect(d.getByRole('button', { name: 'Retry' })).toHaveCount(0)
})

test('F-17 saving a class deleted elsewhere shows "not found" and keeps the input', async ({
  page,
}) => {
  await page.goto(`/schedule/${CLASS_ID.Geometry}/edit?date=${TUE}`)
  const d = dialog(page)
  await expect(field.course(d)).toHaveValue('Geometry')
  const del = await page.request.delete(`${API_URL}/api/classes/${CLASS_ID.Geometry}`)
  expect(del.status()).toBe(204)
  await field.chapter(d).fill('edited after delete')
  const before = await formSnapshot(d)
  await submitButton(d).click()
  await expect(d.getByRole('alert')).toContainText(`Class ${CLASS_ID.Geometry} was not found.`)
  expect(await formSnapshot(d)).toEqual(before)
})

test('F-18 a 500 on save shows a generic banner and keeps the input', async ({ page }) => {
  await page.route('**/api/classes', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 500,
          json: { error: 'internal_error', message: 'Something went wrong. Please try again.' },
        })
      : route.continue(),
  )
  await page.goto(`/schedule/new?date=${THU}`)
  const d = dialog(page)
  await fillForm(d, { course: 'Boom', room: 'A101', instructor: 'Dr. Patel' })
  const before = await formSnapshot(d)
  await submitButton(d).click()
  await expect(d.getByRole('alert')).toHaveText('Something went wrong. Please try again.')
  expect(await formSnapshot(d)).toEqual(before)
})

test('F-19 a 409 with no conflict rows still shows an error (H-4)', async ({ page }) => {
  test.fail(true, 'H-4: conflicts: [] renders nothing; the failed save is silent')
  await page.route('**/api/classes', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 409,
          json: {
            error: 'schedule_conflict',
            message: 'This class overlaps another booking for the same room or instructor.',
            conflicts: [],
          },
        })
      : route.continue(),
  )
  await page.goto(`/schedule/new?date=${THU}`)
  const d = dialog(page)
  await fillForm(d, { course: 'Hidden clash', room: 'A101', instructor: 'Dr. Patel' })
  const resp = page.waitForResponse((r) => isSave('POST')(r.request()))
  await submitButton(d).click()
  expect((await resp).status()).toBe(409)
  await expect(d.getByText('overlaps another booking')).toBeVisible({ timeout: 2000 })
})

test('F-20 a 400 on a field the form lacks still shows the banner', async ({ page }) => {
  await page.route('**/api/classes', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 400,
          json: {
            error: 'validation_error',
            message: 'Some fields are invalid.',
            fields: { body: 'x' },
          },
        })
      : route.continue(),
  )
  await page.goto(`/schedule/new?date=${THU}`)
  const d = dialog(page)
  await fillForm(d, { course: 'Odd', room: 'A101', instructor: 'Dr. Patel' })
  await submitButton(d).click()
  await expect(d.getByRole('alert')).toHaveText('Some fields are invalid.')
  // The field message itself ("x") is never shown anywhere.
  await expect(d.getByText('x', { exact: true })).toHaveCount(0)
})

test('F-21 reference data failure shows Retry, and Retry recovers (NEW-2)', async ({ page }) => {
  test.fail(true, 'NEW-2: Retry on the Add form fetches /api/classes/undefined -> 400 forever')
  await page.route('**/api/rooms', (route) =>
    route.fulfill({
      status: 500,
      json: { error: 'internal_error', message: 'Something went wrong. Please try again.' },
    }),
  )
  await page.goto(`/schedule/new?date=${THU}`)
  const d = dialog(page)
  await expect(d.getByRole('alert')).toHaveText(
    "Couldn't load the form. Something went wrong. Please try again.Retry",
  )
  await page.unroute('**/api/rooms')
  await d.getByRole('button', { name: 'Retry' }).click()
  await expect(field.course(d)).toBeVisible()
})

test('F-21b why Retry fails: it fetches /api/classes/undefined (NEW-2 mechanism)', async ({
  page,
}) => {
  await page.route('**/api/rooms', (route) =>
    route.fulfill({ status: 500, json: { error: 'internal_error', message: 'x' } }),
  )
  await page.goto(`/schedule/new?date=${THU}`)
  const d = dialog(page)
  await expect(d.getByRole('button', { name: 'Retry' })).toBeVisible()
  await page.unroute('**/api/rooms')
  const detail = page.waitForResponse((r) => r.url().endsWith('/api/classes/undefined'))
  await d.getByRole('button', { name: 'Retry' }).click()
  expect((await detail).status()).toBe(400)
  await expect(d.getByRole('alert')).toContainText(
    "Couldn't load the form. Some fields are invalid.",
  )
})

test('F-22 closing during a slow save: the save lands but nobody says so (H-12)', async ({
  page,
}) => {
  test.fail(true, 'H-12: no toast once the form has unmounted')
  await page.route('**/api/classes', async (route) => {
    if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 1500))
    await route.continue()
  })
  await page.goto(`/schedule/new?date=${THU}`)
  const d = dialog(page)
  await fillForm(d, { course: 'Escaped save', start: '13:00', end: '14:00', room: 'A101',
    instructor: 'Dr. Patel' }) // prettier-ignore
  const resp = page.waitForResponse((r) => isSave('POST')(r.request()))
  await submitButton(d).click()
  await page.keyboard.press('Escape')
  await expect(d).toHaveCount(0)
  expect((await resp).status()).toBe(201)
  // The list does refresh (the hook-level onSuccess still runs)...
  await expect(cardTitles(page)).toContainText(['Escaped save'])
  // ...but the toast from the per-call onSuccess never appears.
  await expect(page.getByText('Class added')).toBeVisible({ timeout: 2000 })
})

test('F-x a 409 keeps focus context: the alert is announced', async ({ page }) => {
  await page.goto(`/schedule/new?date=${TUE}`)
  const d = dialog(page)
  await fillForm(d, { course: 'A', start: '09:00', end: '10:00', room: 'Lab 3',
    instructor: 'Mr. Okafor' }) // prettier-ignore
  await submitButton(d).click()
  await expect(savedPanel(page)).toHaveAttribute('role', 'alert')
})
