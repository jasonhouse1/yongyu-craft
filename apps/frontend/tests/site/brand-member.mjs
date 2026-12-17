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
  await page.addInitScript(() => {
    localStorage.setItem('yyc_member_token', 'TEST-ONLY')
    localStorage.setItem('yyc_member_data', JSON.stringify({ name: '測試會員' }))
  })
  let response = { status: 200, json: { items: [{
    id: 'test-inquiry', inquiryType: 'artwork', status: 'newInquiry',
    message: '合成詢價內容', createdAt: '2026-12-17T00:00:00Z',
  }] } }
  await page.route('**/api/member/inquiries', route => route.fulfill(response))
  await page.goto(site + '/member/inquiries')
  await expect(page.getByText('新詢價', { exact: true })).toBeVisible()
  await expect(page.getByText('合成詢價內容')).toBeVisible()
  await shot(page, 'member-inquiries-390')
  response = { status: 503, json: {} }
  await page.reload()
  await expect(page.getByRole('alert').filter({ hasText: '暫時無法取得詢價記錄' })).toBeVisible()
  await expect(page.getByText('尚無詢價記錄')).toHaveCount(0)
  await shot(page, 'member-inquiries-error')
  await page.goto(site + '/member')
  await expect(page.getByText('暫時無法取得筆數')).toBeVisible()
  response = { status: 200, json: { items: [] } }
  await page.goto(site + '/member/inquiries')
  await expect(page.getByText('尚無詢價記錄')).toBeVisible()
  await page.close()
}
