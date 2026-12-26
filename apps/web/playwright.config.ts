import { defineConfig, devices } from '@playwright/test';
import { APP_URL } from './e2e/settings';

/** The tests use the real API, PostgreSQL and Mailpit. Run `docker compose up -d --wait` first. */
export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  // Each test makes its own persons, so the tests can operate together in one database.
  fullyParallel: true,
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: { baseURL: APP_URL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'mobile',
      testMatch: 'quality.spec.ts',
      use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 } },
    },
  ],
  webServer: {
    command: 'tsx --conditions=dh-source e2e/server.ts',
    url: `${APP_URL}/api/health/ready`,
    timeout: 60_000,
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
  },
});
