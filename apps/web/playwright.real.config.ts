import { defineConfig, devices } from '@playwright/test';

/** Runs the UI against the REAL Worker + local D1: `pnpm --filter @storefront/api dev` (port 8787, serves apps/web/dist). Local only. */
export default defineConfig({
  testDir: './e2e-real',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:8787',
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH, args: ['--no-sandbox'] } : { args: ['--no-sandbox'] },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 800 } } }],
});
