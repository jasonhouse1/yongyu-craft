import { expect } from '@playwright/test'
import assert from 'node:assert/strict'

export default async function ({ api, site, makePage }) {
  const page = await makePage(390, 844)
  let status
  let json
  const headers = {
    'Access-Control-Allow-Origin': site,
    'Access-Control-Allow-Headers': 'X-Admin-Key',
  }
  await page.route('**/api/admin/works?limit=1', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    return status ? route.fulfill({ status, headers, json }) : route.abort()
  })
  const submit = page.getByRole('button', { name: '登入', exact: true })
  const alert = page.locator('main').getByText(/登入驗證未通過|嘗試次數過多|連線失敗/)
  // 首次開啟後台路由可能觸發隔離 Next 開發伺服器編譯。
  const routeReady = { timeout: 60000 }
  await page.goto(site + '/admin/inquiries')
  await expect(page.getByText(/權限不足/)).toBeVisible(routeReady)
  for (const code of [401, 403, 429, 500, 503, 200, 0]) {
    status = code
    json = code === 200 ? { items: {}, page: 1, limit: 1, total: 1 } : {}
    await page.goto(site + '/admin/login')
    await api.fillAdminLogin(page)
    await submit.click()
    await expect(alert).toHaveText(code === 429 ? /稍後再試/ : code === 401 || code === 403 ? /未通過/ : /連線失敗/)
    await expect(page).toHaveURL(site + '/admin/login')
    assert.equal((await page.context().cookies()).some(cookie => cookie.name === 'admin_key'), false)
  }
  status = 200
  json = { items: [], page: 1, limit: 1, total: 0 }
  await submit.click()
  await expect(page.getByRole('heading', { name: '控制台' })).toBeVisible(routeReady)
  await page.getByRole('link', { name: /詢價管理/ }).click()
  await expect(page.getByText('尚無詢價').or(page.getByRole('button', { name: '下一頁' }))).toBeVisible(routeReady)
  await page.close()
}
