import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // A zone with DST, so the date helpers are tested across clock changes.
    env: { TZ: 'America/New_York' },
  },
})
