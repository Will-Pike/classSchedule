import { defineConfig, devices } from '@playwright/test'
import { API_URL, BACKEND_DIR, E2E_DATABASE_URL, PYTHON } from './e2e/env'

/**
 * E2E tests against the real app: Playwright starts the API on the separate
 * `schedule_e2e` database and the Vite dev server. `reuseExistingServer: false`
 * makes the run fail fast if something already listens on :8000 or :5173, so a
 * dev server (and the dev database) is never used by mistake.
 *
 * Setup once: CREATE DATABASE schedule_e2e (see docs/review/FINDINGS.md), then
 *   npx playwright install chromium
 *   npm run e2e
 */
export default defineConfig({
  testDir: 'e2e',
  // One shared database, reseeded before every test: run tests one at a time.
  workers: 1,
  fullyParallel: false,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    baseURL: 'http://localhost:5173',
    locale: 'en-US',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'mobile',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 375, height: 812 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: [
    {
      command: `"${PYTHON}" -m uvicorn app.main:app --port 8000`,
      cwd: BACKEND_DIR,
      env: { DATABASE_URL: E2E_DATABASE_URL },
      url: `${API_URL}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'npm run dev -- --strictPort',
      url: 'http://localhost:5173',
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
})
