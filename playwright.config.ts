/**
 * Playwright E2E configuration for Sysprose.
 *
 * Drives the *built* app served by `vite preview` on :4173 (the vboxsf share is
 * slow, so the build/node_modules live on the home filesystem — see PROJECT
 * ROOT note). Four spec files run at once on a machine with the cores for it
 * (measured 2026-12-23: 239 tests in 6 minutes, 12.5 one at a time): each test
 * has a browser context, so a store, of its own, and the preview server only
 * serves files. A smaller machine, CI, and a headed run keep one worker.
 *
 * Browser: the bundled Chromium is used by default (verified to launch headless
 * in this environment via scripts/smoke.mjs). If a future environment lacks the
 * system libraries Chromium needs, set `channel: 'chrome'` in `use` below to
 * fall back to the system Google Chrome (which is installed at
 * /usr/bin/google-chrome).
 */

import { availableParallelism } from 'node:os';
import { defineConfig, devices } from '@playwright/test';

/**
 * Watch the suite drive a REAL visible browser:
 *
 *     HEADED=1 npx playwright test undo-redo-deep       # on your desktop
 *     HEADED=1 SLOWMO=400 npx playwright test           # slow enough to follow
 *     VIDEO=1 npx playwright test <spec>                # .webm per test instead
 *
 * `HEADED` needs a display (`DISPLAY` set). `SLOWMO` is the per-action pause in
 * ms (default 150) — without it a headed run is far too fast to read. `VIDEO`
 * records `test-results/e2e/<test>/video.webm` and works headless too, which is
 * the option to use over SSH or in CI.
 *
 * ⚠️ A headed run takes real keyboard focus on the desktop: anything typed while
 * it runs lands in whatever field the test has focused (observed once as a
 * `prop-value` of "3dddd" and a spurious failure). Don't type during a headed
 * run — or use `VIDEO=1` headless and watch the recording instead.
 */
const HEADED = !!process.env.HEADED;
const SLOWMO = Number(process.env.SLOWMO ?? 150);

export default defineConfig({
  testDir: 'test/e2e',
  outputDir: 'test-results/e2e',
  fullyParallel: false,
  workers: !HEADED && !process.env.CI && availableParallelism() >= 12 ? 4 : 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },

  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['json', { outputFile: 'test-results/e2e-results.json' }],
  ],

  use: {
    baseURL: 'http://localhost:4173',
    headless: !HEADED,
    launchOptions: HEADED ? { slowMo: SLOWMO } : {},
    video: process.env.VIDEO ? 'on' : 'off',
    screenshot: 'on',
    trace: 'on-first-retry',
    // To fall back to the system Chrome (missing-libs environments), uncomment:
    // channel: 'chrome',
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], channel: undefined },
    },
  ],

  // The preview server sends COOP/COEP (`vite.config.ts`), so the pages under test are cross-origin
  // isolated and the palette's solver checks run z3 in them; `SYSPROSE_NO_ISOLATION=1` in the
  // environment turns that off, as real Google sign-in needs (the Drive specs fake Google with
  // `page.route`, which COEP lets through). The E2E suite needs the isolated preview: with
  // `SYSPROSE_NO_ISOLATION=1` the two z3-in-page tests of palette-checks.spec.ts skip, as the preview then
  // sends no COOP or COEP.
  // Two servers: the built app (vite preview :4173) and the Yjs collaboration
  // relay (`npm run collab` on :1234). The relay is Node-only (imports "ws") and
  // is exercised solely by test/e2e/collab.spec.ts — the browser never imports it.
  webServer: [
    {
      command: 'npm run build && npm run preview',
      url: 'http://localhost:4173',
      timeout: 180_000,
      reuseExistingServer: true,
    },
    {
      command: 'npm run collab',
      url: 'http://localhost:1234',
      timeout: 60_000,
      reuseExistingServer: true,
    },
  ],
});
