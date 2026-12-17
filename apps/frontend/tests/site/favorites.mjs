import { expect } from '@playwright/test'
import assert from 'node:assert/strict'

export default async function ({ site, makePage }) {
  const page = await makePage(390, 844)
  await page.addInitScript(() => {
    localStorage.setItem('yyc_member_token', 'TEST-ONLY')
    localStorage.setItem('yyc_member_data', JSON.stringify({ name: '測試會員收藏' }))
  })
  const work = { id: 'test-ring', titleZh: '測試收藏戒指', categoryId: 'ring', coverImage: '' }
  let status = 401
  let deleteStatus = 429
  let items = [work]
  let reads = 0
  const headers = {
    'Access-Control-Allow-Origin': site, 'Access-Control-Allow-Headers': 'Authorization',
    'Access-Control-Allow-Methods': 'GET, DELETE, OPTIONS',
  }
  await page.route('**/api/member/favorites**', async route => {
    const method = route.request().method()
    if (method === 'OPTIONS') return route.fulfill({ headers, status: 204 })
    if (method === 'DELETE') {
      if (deleteStatus === 200) items = []
      return route.fulfill({ headers, status: deleteStatus, json: { success: deleteStatus === 200 } })
    }
    reads++
    if (status === 0) return route.abort()
    return route.fulfill({ headers, status, json: { items } })
  })
  const empty = page.getByText('尚未收藏任何作品')
  for (const [code, text] of [[401, '登入已失效'], [429, '暫時無法確認'], [503, '暫時無法確認'], [0, '暫時無法確認']]) {
    status = code
    await page.goto(site + '/member/favorites')
    await expect(page.getByRole('status').filter({ hasText: text })).toBeVisible()
    await expect(empty).toHaveCount(0)
    await page.goto(site + '/member')
    const card = page.locator('main a[href="/member/favorites"]')
    await expect(card).toContainText(text)
    await expect(card).not.toContainText('0件')
  }
  status = 200
  await page.goto(site + '/member/favorites')
  const remove = page.getByRole('button', { name: /取消收藏/ })
  await expect(remove).toBeVisible()
  const before = reads
  await remove.click()
  await expect(page.locator('main').getByRole('alert')).toContainText('操作過於頻繁')
  await expect(remove).toBeVisible()
  assert.ok(reads > before)
  await expect(empty).toHaveCount(0)
  deleteStatus = 200
  await remove.click()
  await expect(empty).toBeVisible()
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0)
  await page.close()
}
