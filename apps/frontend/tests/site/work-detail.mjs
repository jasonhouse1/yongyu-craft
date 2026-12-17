import { expect } from '@playwright/test'

export default async function ({ site, makePage }) {
  const page = await makePage(390, 844)
  for (const id of ['test-429', 'test-503', 'test-envelope', 'test-malformed', 'featured', 'search']) {
    await page.goto(site + '/works/ring/' + id)
    await expect(page.getByRole('heading', { name: '作品暫時無法載入' })).toBeVisible()
    await expect(page).toHaveTitle(/作品暫時無法載入/)
    await expect(page.getByRole('button', { name: '重新載入' })).toBeVisible()
    await expect(page.getByRole('link', { name: '前往一般詢價' })).toHaveAttribute('href', '/inquiry')
  }
  await page.goto(site + '/works/ring/missing')
  await expect(page.locator('main')).not.toContainText('作品暫時無法載入')
  await expect(page.getByText(/could not be found/i)).toBeVisible()
  await page.goto(site + '/works/ring/test-ring')
  await expect(page.getByRole('heading', { name: '測試用戒指' })).toBeVisible()
  await expect(page).toHaveTitle(/測試用戒指/)
  await page.close()
}
