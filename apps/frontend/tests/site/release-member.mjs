import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { randomBytes, randomUUID } from 'node:crypto'

export default async function verify({ site, makePage }) {
  const page = await makePage(390, 844)
  const marker = randomBytes(32).toString('hex')
  const calls = []
  let leaked = false
  let unavailable = true
  page.on('request', req => {
    if (req.url().includes(marker) || req.headers().referer?.includes(marker)) leaked = true
  })
  await page.route('**/api/member/**', async route => {
    const req = route.request()
    const headers = { 'Access-Control-Allow-Origin': site, 'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS' }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const action = new URL(req.url()).pathname.split('/').pop()
    const credential = ['verify', 'reset-password'].includes(action)
    const valid = req.method() === 'POST' && (!credential || req.postDataJSON().token === marker)
    calls.push([action, valid])
    const status = unavailable ? 503 : valid ? 200 : 400
    await route.fulfill({ status, headers, json: unavailable ? { message: '目前無法提供信箱驗證或密碼重設服務。' } : { verified: valid } })
  })
  try {
    for (const action of ['register', 'forgot-password']) {
      unavailable = true
      await page.goto(site + '/member/' + action)
      await page.locator('input[type=email]').fill('test@example.invalid')
      if (action === 'register') await page.locator('input[type=password]').fill(randomUUID())
      await page.locator('button[type=submit]').click()
      await expect(page.getByText(/目前無法/)).toBeVisible()
      unavailable = false
      await page.locator('button[type=submit]').click()
      await expect(page.getByText(/若收到/)).toBeVisible()
      await expect(page.getByText(/已寄出|EMAIL SENT|VERIFICATION SENT/)).toHaveCount(0)
    }
    for (const action of ['verify', 'reset-password']) {
      // 不將合成憑證傳給導覽工具的網址或其錯誤明細。
      await page.addInitScript(({ path, value }) => {
        if (location.pathname === path) history.replaceState(null, '', path + '#token=' + value)
      }, { path: '/member/' + action, value: marker })
      await page.goto(site + '/member/' + action)
      if (action === 'verify') {
        await page.getByRole('button', { name: '確認驗證' }).click()
        await expect(page.getByText(/信箱已驗證/)).toBeVisible()
      } else {
        await page.locator('input[type=password]').fill(randomUUID())
        await page.locator('button[type=submit]').click()
        await expect(page.getByText(/密碼已重設/)).toBeVisible()
      }
      assert.ok(page.url() === site + '/member/' + action)
    }
    assert.equal(leaked, false)
    assert.deepEqual(calls.map(([name, valid]) => valid && name),
      ['register', 'register', 'forgot-password', 'forgot-password', 'verify', 'reset-password'])
  } finally {
    await page.close()
  }
}
