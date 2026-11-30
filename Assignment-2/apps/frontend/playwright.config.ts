import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  outputDir: 'test-results',
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [
    ['list'],
    ['json', { outputFile: 'test-results/playwright-report.json' }],
    ['junit', { outputFile: 'test-results/playwright-junit.xml' }],
  ],
  use: {
    baseURL: 'http://localhost:3100',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    headless: true,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: [
    {
      command: 'node apps/backend/scripts/run-browser-test-command.cjs',
      url: 'http://127.0.0.1:3101/api/v1/health/ready',
      reuseExistingServer: false,
      timeout: 120_000,
      cwd: '../..',
    },
    {
      command: 'npm run dev -- --port 3100',
      url: 'http://localhost:3100/login',
      reuseExistingServer: false,
      timeout: 300_000,
      cwd: '.',
      env: { NEXT_PUBLIC_API_URL: 'http://127.0.0.1:3101/api/v1' },
    },
  ],
});
