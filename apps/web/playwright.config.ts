import { defineConfig, devices } from '@playwright/test';

/**
 * E2E runs against a running web app (paper mode) + API.
 *   E2E_BASE_URL=http://localhost:3000 npx playwright test
 * Set E2E_START=1 to let Playwright start `next dev` itself (the API must already be running).
 */
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:3000';

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1280, height: 900 },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } } }],
  webServer: process.env.E2E_START
    ? { command: 'npx -y pnpm@9.15.4 dev', url: baseURL, reuseExistingServer: true, timeout: 120_000 }
    : undefined,
});
