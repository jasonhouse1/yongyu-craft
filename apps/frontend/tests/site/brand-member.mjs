import { expect } from '@playwright/test'
import assert from 'node:assert/strict'

export default async function ({ site, makePage, shot }) {
  for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1280, 800]]) {
    const page = await makePage(width, height, width < 800)
    await page.goto(site + '/about')
    await expect(page.getByRole('heading', { name: '關於永裕工藝' })).toBeVisible()
    await expect(page.getByRole('link', { name: '探索作品' })).toHaveAttribute('href', '/works')
    await expect(page.getByRole('link', { name: '填寫詢價單' })).toHaveAttribute('href', '/inquiry')
    await expect(page.locator('main')).not.toContainText(/2010|創立年份|數百年|最高品質|累計作品/)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
    await shot(page, 'about-' + width)
    if (width === 390) {
      await page.getByRole('link', { name: '填寫詢價單' }).scrollIntoViewIfNeeded()
      await shot(page, 'about-inquiry-390')
    }
    await page.close()
  }
  const page = await makePage(390, 844, true)
  await page.goto(site + '/member')
  await page.goto(site + '/')
  await expect(page.locator('.craft-row')).toHaveText(['台灣金工', '手工珠寶', '客製詢價'])
  await page.goto(site + '/works')
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', '瀏覽永裕工藝珠寶作品集，探索款式並洽詢作品與客製需求。')
  let historyRequests = 0
  await page.goto(site + '/member')
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/member/inquiries') historyRequests++
  })
  const notice = page.getByText('目前暫不提供線上查閱詢價紀錄。', { exact: false })
  for (const account of ['測試會員', '第二位測試會員']) {
    await page.evaluate(name => {
      localStorage.setItem('yyc_member_token', 'TEST-ONLY-' + encodeURIComponent(name))
      localStorage.setItem('yyc_member_data', JSON.stringify({ name }))
    }, account)
    await page.goto(site + '/member')
    await expect(page.getByText('歡迎，' + account)).toBeVisible()
    await expect(notice).toBeVisible()
    await page.getByRole('link', { name: /詢價記錄/ }).last().click()
    await expect(page.getByRole('link', { name: '前往站內詢價 →' })).toHaveAttribute('href', '/inquiry', { timeout: 20000 })
    await page.reload()
    await expect(notice).toBeVisible()
    await page.goBack()
    await expect(notice).toBeVisible()
  }
  await page.route('**/api/member/favorites', route => route.fulfill({ headers: {
    'Access-Control-Allow-Origin': site,
    'Access-Control-Allow-Headers': 'Authorization',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
  }, json: {
    items: [{ id: 'test-ring', titleZh: '公開測試戒指', categoryId: 'ring', coverImage: '' }],
  } }))
  await page.reload()
  await expect(page.locator('main a[href="/member/favorites"]')).toContainText('1件')
  await page.goto(site + '/member/favorites')
  await expect(page.getByText('公開測試戒指')).toBeVisible()
  await expect(page.locator('main a[href^="/works/"]')).toHaveCount(1)
  assert.equal(historyRequests, 0)
  await page.close()
}
