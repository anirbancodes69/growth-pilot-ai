import { defineConfig, devices } from '@playwright/test';

/** End-to-end tests run against the production images in the test stack (`make test-e2e`). */
export default defineConfig({
  testDir: './e2e',
  outputDir: '/tmp/playwright-results',
  forbidOnly: process.env['CI'] === 'true',
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: process.env['E2E_BASE_URL'] ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
