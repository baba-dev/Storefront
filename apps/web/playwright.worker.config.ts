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
    baseURL: 'http://localhost:8787',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // Wrangler serves both built SPA assets and /api/v1 on ONE origin, like production.
  webServer: [
    { command: 'node tests/woo-mock-gateway.mjs',
      url: 'http://127.0.0.1:8788/__control/state', reuseExistingServer: false,
      timeout: 30000, cwd: '../..' },
    { command: 'pnpm --filter @storefront/api exec wrangler dev --local --port 8787',
      url: 'http://localhost:8787/api/health', reuseExistingServer: false,
      timeout: 120000, cwd: '../..' }
  ],
});
