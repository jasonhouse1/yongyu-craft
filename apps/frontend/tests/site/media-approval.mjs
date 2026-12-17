import { expect } from '@playwright/test'

export default async function ({ site, makePage }) {
  const page = await makePage(390, 844)
  const attempted = []
  page.on('request', request => {
    if (/\/(detail-2\.png|lumiere-hero\.mp4)(?:$|[?#])/.test(request.url())) attempted.push(request.url())
  })
  await page.addInitScript(() => {
    localStorage.setItem('yyc_member_token', 'TEST-ONLY')
    localStorage.setItem('yyc_member_data', JSON.stringify({ name: '測試會員' }))
  })
  for (const route of ['/', '/works', '/member/favorites']) {
    await page.goto(site + route)
    const card = page.locator('a[href="/works/ring/test-empty"]')
    await expect(card).toContainText('尚無作品照片')
    await expect(card.locator('img')).toHaveCount(0)
  }
  await page.goto(site + '/works/ring/test-empty')
  await expect(page.getByText('尚無作品照片')).toBeVisible()
  await expect(page.locator('meta[property="og:image"], video')).toHaveCount(0)
  expect(attempted).toEqual([])
  await page.close()
}
