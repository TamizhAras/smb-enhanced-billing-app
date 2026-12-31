import { defineConfig, devices } from '@playwright/test';

// Use localhost because the backend CORS policy explicitly allows it.
const frontendUrl = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173';
const backendUrl = process.env.PLAYWRIGHT_API_URL || 'http://127.0.0.1:4000';
const reuseExistingServer = !process.env.CI;

export default defineConfig({
  testDir: './tests',
  globalSetup: './tests/global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? [['html', { open: 'never' }], ['line']] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: frontendUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    ...devices['Desktop Chrome']
  },
  webServer: [
    {
      command: 'npm run start',
      cwd: './backend',
      url: `${backendUrl}/health`,
      reuseExistingServer,
      timeout: 120_000
    },
    {
      // Keep the browser origin aligned with the backend CORS allowlist and
      // the default PLAYWRIGHT_BASE_URL (http://localhost:5173).
      command: 'npm run dev',
      cwd: '.',
      url: frontendUrl,
      reuseExistingServer,
      timeout: 120_000
    }
  ],
  projects: [
    {
      name: 'web-chromium',
      testMatch: /.*\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] }
    }
  ]
});
