import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: '.', testMatch: 'guides.spec.mjs', workers: 1, retries: 0,
  timeout: 45_000, expect: { timeout: 10_000 },
  outputDir: './artifacts/browser',
  reporter: [['line'], ['json', { outputFile: './artifacts/results.json' }]],
  use: { baseURL: process.env.CONTENT_BASE_URL ?? 'http://127.0.0.1:4316',
    browserName: 'chromium', headless: true, contextOptions: { reducedMotion: 'reduce' },
    screenshot: 'only-on-failure', trace: 'retain-on-failure',
  },
})
