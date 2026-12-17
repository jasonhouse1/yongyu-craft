import assert from 'node:assert/strict'
import { expect } from '@playwright/test'

export default async function ({ site, api, makePage, shot }) {
  const page = await makePage(1280, 800)
  const url = site + '/admin/inquiries'
  const button = name => page.getByRole('button', { name })
  const visible = async text => expect(page.getByText(text).first()).toBeVisible({ timeout: 20000 })
  const widths = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
  const inboxBefore = api.inbox.length
  api.rows.length = 0
  api.events.length = 0
  await page.goto(url)
  await visible(/權限不足/)
  await shot(page, 'admin-denied')
  await api.authorize(page, site)
  let resume
  api.faults.pause = new Promise(resolve => { resume = resolve })
  await page.reload()
  await visible(/正在載入詢價清單/)
  await shot(page, 'admin-loading')
  resume()
  await visible('尚無詢價')
  await shot(page, 'admin-empty')
  api.faults.admin = 503
  await button('重新整理').click()
  await visible(/讀取失敗/)
  await expect(page.getByText('尚無詢價')).toHaveCount(0)
  await shot(page, 'admin-error')
  api.faults.admin = 0
  // 同一毫秒的合成詢價，用編號確認跨頁沒有重複或缺漏。
  for (let i = 1; i <= 105; i++) {
    const n = String(i).padStart(3, '0')
    api.rows.push({
      id: 'test-' + n, name: '測試客戶 ' + n, email: 'test@example.invalid', status: 'newInquiry',
      createdAt: new Date('2026-12-17T03:00:00Z'), updatedAt: new Date('2026-12-17T03:00:00Z'),
      message: '本機測試，請勿寄出。\n想了解戒圍與鑲座工法。', workId: 'test-ring',
      needsShipping: false, inquiryType: 'artwork', adminNote: '測試內部備註',
    })
  }
  await button('重試').click()
  await visible(/共 105 筆/)
  await shot(page, 'admin-list-1280')
  await page.getByLabel('依處理狀態篩選').selectOption('pending')
  await visible(/沒有符合此狀態/)
  await button('查看全部').click()
  await visible(/共 105 筆/)
  await button('只看通知待核對').click()
  await expect(button(/只看通知待核對/)).toHaveAttribute('aria-pressed', 'true')
  await visible(/共 105 筆/)
  const names = []
  for (let p = 1; p <= 6; p++) {
    if (p > 1) await button('下一頁').click()
    await visible('第 ' + p + ' / 6 頁')
    names.push(...await page.locator('tbody th').allTextContents())
  }
  assert.deepEqual(names, api.rows.map(row => row.name).reverse())
  await expect(button('下一頁')).toBeDisabled()
  await shot(page, 'admin-page-6')
  await button(/查看 測試客戶 001/).click()
  await visible(/想了解戒圍/)
  await expect(page.getByText('缺少事件')).toHaveCount(2)
  await expect(page.getByRole('link', { name: /測試用戒指/ })).toHaveAttribute('href', '/works/ring/test-ring')
  await shot(page, 'admin-detail-1280')
  await page.getByLabel(/內部備註/).fill('測試紀錄，未實際寄出')
  await page.getByLabel('處理狀態', { exact: true }).selectOption('contacted')
  await button('標記已聯繫').click()
  await visible(/未寄出回覆/)
  await visible('第 6 / 6 頁')
  assert.equal(api.rows[0].adminNote, '測試紀錄，未實際寄出')
  assert.equal(api.inbox.length, inboxBefore)
  await page.getByLabel('依處理狀態篩選').selectOption('contacted')
  await visible(/共 1 筆/)
  for (const [width, height] of [[768, 1024], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await widths()
    await shot(page, 'admin-list-' + width)
    await button(/查看 測試客戶 001/).click()
    await visible(/想了解戒圍/)
    await widths()
    await shot(page, 'admin-detail-' + width)
    await button(/返回列表/).click()
    await visible(/共 1 筆/)
  }
  await button(/查看 測試客戶 001/).click()
  await page.getByLabel(/內部備註/).fill('本機測試舊版')
  api.rows[0].updatedAt = new Date(Date.now() + 10000)
  await button('儲存紀錄').click()
  await visible(/其他人已更新/)
  assert.equal(api.rows[0].adminNote, '測試紀錄，未實際寄出')
  await button('重新載入詳情').click()
  await expect(page.getByLabel(/內部備註/)).toHaveValue('測試紀錄，未實際寄出')
  await page.context().clearCookies()
  await page.getByLabel(/內部備註/).fill('測試權限失效')
  await button('儲存紀錄').click()
  await visible(/權限不足/)
  await expect(page.getByText(/想了解戒圍/)).toHaveCount(0)
  assert.equal(api.rows[0].adminNote, '測試紀錄，未實際寄出')
  await page.close()
}
