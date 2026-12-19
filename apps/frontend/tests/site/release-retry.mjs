import assert from 'node:assert/strict'
import { expect } from '@playwright/test'

// 實庫與離線共用完全相同的瀏覽器動作。只有作品狀態切換與交易查核由外部提供。
export async function retryCases({ site, makePage }, transition) {
  for (const id of ['RT-01', 'RT-02']) {
    const firstLinked = id === 'RT-02'
    const page = await makePage(390, 844, true)
    try {
      const submit = page.locator('button[type=submit]')
      const fill = async () => {
        await page.locator('#f-name').fill('合成測試')
        await page.locator('#f-email').fill('rf01@example.invalid')
        await page.locator('#f-message').fill(id + ' 合成詢價')
      }
      const url = site + '/inquiry?workId=test-custom-slug'
      await page.goto(url)
      await expect(page.locator('.inquiry-work')).toContainText(firstLinked ? '測試用客製戒指' : '暫時無法確認作品')
      const type = firstLinked ? 'custom' : 'artwork'
      await expect(page.locator('#f-type')).toHaveValue(type)
      await fill()
      let original, key
      await page.route('**/api/inquiries', async route => {
        if (route.request().method() !== 'POST') return route.fallback()
        key = route.request().headers()['idempotency-key']
        const response = await route.fetch({ maxRetries: 0, maxRedirects: 0 })
        if (response.status() === 201) original = await response.json()
        await route.abort()
      }, { times: 1 })
      await submit.tap()
      await expect(page.locator('#inquiry-submit-error')).toContainText('暫時無法確認')
      assert.ok(key && original?.inquiryId && original.createdAt)
      await transition(id, 'first')
      await page.reload()
      await expect(page.getByText(/上次送出結果尚未確認/)).toBeVisible()
      await expect(page.locator('.inquiry-work')).toContainText(firstLinked ? '沿用原作品編號核對' : '一般詢價')
      await expect(page.getByText(/測試用客製戒指/)).toHaveCount(0)
      if (firstLinked) await page.locator('#f-type').selectOption(type)
      await expect(page.locator('#f-type')).toHaveValue(type)
      await fill()
      const retry = page.waitForResponse(r => r.url().endsWith('/api/inquiries') && r.request().method() === 'POST')
      await submit.tap()
      const response = await retry
      assert.equal(response.status(), 201)
      assert.ok(response.request().headers()['idempotency-key'] === key)
      const body = response.request().postDataJSON()
      assert.equal(body.workId, firstLinked ? 'test-custom' : undefined)
      assert.equal(body.inquiryType, type)
      const receipt = await response.json()
      assert.ok(receipt.inquiryId === original.inquiryId && receipt.createdAt === original.createdAt)
      await expect(page.getByRole('heading', { name: '詢價已送出' })).toBeVisible()
      await expect(page.locator('.inquiry-receipt')).not.toContainText('測試用客製戒指')
      await transition(id, 'retry')
    } finally {
      await page.close()
    }
  }
}

export default async function offline(context) {
  const { works, api } = context
  const work = works[1]
  const previous = work.status
  const rows = api.rows.length
  const events = api.events.length
  work.status = 'archived'
  try {
    await retryCases(context, async (id, stage) => {
      const n = id === 'RT-01' ? 1 : 2
      assert.equal(api.rows.length - rows, n)
      assert.equal(api.events.length - events, 2 * n)
      assert.equal(api.rows[0].workId, n === 1 ? null : work.id)
      if (stage === 'first') work.status = n === 1 ? 'published' : 'archived'
      console.log(id, stage, '累計單數與通知事件', n, 2 * n)
    })
  } finally {
    work.status = previous
  }
}
