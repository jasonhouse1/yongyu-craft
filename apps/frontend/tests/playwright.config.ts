import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: '.', testMatch: process.env.SEC001_GALLERY === 'true' ? 'gallery.browser.ts' : 'media.browser.ts', workers: 1,
  outputDir: process.env.SEC001_GALLERY === 'true' ? '../../../artifacts/sec001/gallery-browser' : '../../../artifacts/sec001/browser',
  use: { baseURL: process.env.SEC001_BASE_URL ?? 'http://127.0.0.1:4312', screenshot: 'on', trace: 'retain-on-failure' },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }, { name: 'mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } }],
})
