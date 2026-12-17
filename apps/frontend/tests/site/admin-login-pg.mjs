import assert from 'node:assert/strict'
import { expect } from '@playwright/test'

export default async function ({ site, makePage }) {
  const backend = process.env.YY_PG_BROWSER_ORIGIN
  const session = process.env.YY_PG_BROWSER_SESSION
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(backend ?? '') || !session) {
    throw Error('實庫登入驗收僅接受隔離後端')
  }
  const page = await makePage(390, 844)
  const choice = { timeout: 60000 }
  const cors = {
    'Access-Control-Allow-Origin': site,
    'Access-Control-Allow-Headers': 'X-Admin-Key, Content-Type',
  }
  const observed = []
  await page.route('**/api/admin/works?limit=1', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    const path = new URL(route.request().url())
    assert.equal(route.request().method(), 'GET')
    const response = await fetch(backend + path.pathname + path.search, {
      headers: { 'x-admin-key': route.request().headers()['x-admin-key'] ?? '' },
      redirect: 'error',
    })
    observed.push(response.status)
    return route.fulfill({ status: response.status, headers: cors, json: await response.json() })
  })
  try {
    await page.goto(site + '/admin/inquiries')
    await expect(page.getByText(/權限不足/)).toBeVisible(choice)
    await page.goto(site + '/admin/login')
    const input = page.getByLabel('ADMIN KEY')
    const submit = page.getByRole('button', { name: '登入', exact: true })
    await input.fill('ap-r10-invalid')
    await submit.click()
    await expect(page.getByText('登入驗證未通過。')).toBeVisible(choice)
    assert.equal((await page.context().cookies()).some(cookie => cookie.name === 'admin_key'), false)
    await input.fill(session)
    await submit.click()
    await expect(page.getByRole('heading', { name: '控制台' })).toBeVisible(choice)
    assert.equal((await page.context().cookies()).some(cookie => cookie.name === 'admin_key' && cookie.value === session), true)
    await page.getByRole('link', { name: /詢價管理/ }).click()
    await expect(page.getByRole('rowheader', { name: '本機測試' }).first()).toBeVisible(choice)
    assert.deepEqual(observed, [401, 200])
    await page.getByRole('button', { name: '登出' }).click()
    await expect(page.getByRole('heading', { name: '後台登入' })).toBeVisible(choice)
    assert.equal((await page.context().cookies()).some(cookie => cookie.name === 'admin_key'), false)
  } finally {
    await page.close()
  }
}
