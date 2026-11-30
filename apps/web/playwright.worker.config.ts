import { defineConfig, devices } from '@playwright/test';

// Separate from Claude's mocked UI suite. Local Worker only; no production URL override.
export default defineConfig({
  testDir: './e2e-worker',
  forbidOnly: !!process.env.CI,
  outputDir: './test-results/worker',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { outputFolder: 'playwright-worker-report', open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:5173',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    { command: 'pnpm --filter @storefront/api exec wrangler dev --local --port 8787', url: 'http://localhost:8787/api/health', reuseExistingServer: false, timeout: 120_000, cwd: '../..' },
    { command: 'pnpm dev', url: 'http://localhost:5173', reuseExistingServer: false, timeout: 120_000 },
  ],
});
