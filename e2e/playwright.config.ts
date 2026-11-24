/**
 * Two widths, because two of them matter.
 *
 * 1440 is the desk — Sales Admin works three hundred cases a day on a laptop.
 * 375 is the approver, who decides from a phone in thirty seconds off an email
 * link, and whose queue rendered every title as a single letter for an entire
 * release because nothing looked at it.
 *
 * The suite drives a **built** DIMS: the API serves the SPA out of the
 * repository's `public/`, so `npm run build && npm --prefix src/Dims.Api run
 * build` is what has to have happened first. It starts that server itself.
 *
 * It runs against `dims_test` on a port of its own, so it never touches the
 * database a developer has been clicking around in and never fights the server
 * already on :3001. `scripts/guard-test-db.mjs` is what points it there - the
 * same gate the API suite goes through, so there is one answer to "which
 * database is the test world" and one answer to where its documents live.
 *
 * The cases it opens are the ones `npm run seed:scenarios:test` made, listed
 * in `e2e/scenarios.json`. Point `DIMS_BASE_URL` somewhere else to run the
 * same specs against a deployed environment.
 */

import { defineConfig, devices } from '@playwright/test'

const PORT = process.env.DIMS_PORT ?? '3101'
const BASE = process.env.DIMS_BASE_URL ?? `http://127.0.0.1:${PORT}`

export default defineConfig({
  testDir: './specs',
  // Serial, and one worker. These tests share one database and several of them
  // move the same instrument; parallel runs would be testing the seed.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  timeout: 45_000,
  expect: { timeout: 8_000 },

  use: {
    baseURL: BASE,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },

  projects: [
    {
      name: 'desk',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
      testIgnore: [/approver-mobile/, /matrix/],
    },
    {
      name: 'approver-phone',
      use: { ...devices['Pixel 5'] },
      testMatch: /approver-mobile/,
    },
    /*
     * The approval matrix's screens, after everything else: one of them turns
     * the global switch on, and nothing else may be submitting while it is.
     * Both widths, because the people it names decide from a phone.
     */
    {
      name: 'matrix',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
      testMatch: /matrix/,
      dependencies: ['desk', 'approver-phone'],
    },
    {
      name: 'matrix-phone',
      use: { ...devices['Pixel 5'] },
      testMatch: /matrix/,
      dependencies: ['matrix'],
    },
  ],

  webServer: {
    // Through the guard, which is the only thing that sets DATABASE_URL and
    // BLOB_ROOT for a test command. The guard runs its child in the API
    // package, so `dist/main.js` is `src/Dims.Api/dist/main.js`.
    command: `node ../scripts/guard-test-db.mjs PORT=${PORT} DIMS_DISABLE_SCHEDULE=1 node dist/main.js`,
    url: `${BASE}/health`,
    reuseExistingServer: true,
    timeout: 60_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
})
