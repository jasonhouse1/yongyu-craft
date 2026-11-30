import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: '.', testMatch: 'media.browser.ts', workers: 1,
  outputDir: '../../../artifacts/sec001/browser',
  use: { baseURL: process.env.SEC001_BASE_URL ?? 'http://127.0.0.1:4312', screenshot: 'on', trace: 'retain-on-failure' },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }, { name: 'mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } }],
})
