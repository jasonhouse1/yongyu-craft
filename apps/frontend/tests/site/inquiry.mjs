import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { expect } from '@playwright/test'

export default async function ({ site, api, works, out, makePage, shot }) {
  const page = await makePage(390, 844, true)
  const submit = page.locator('button[type=submit]')
  const heading = page.getByRole('heading', { name: '詢價已送出' })
  const another = page.getByRole('button', { name: '另填一筆詢價' })
  const fill = async (label, email = 'test+site@example.invalid') => {
    await page.locator('#f-name').fill('測試客戶・' + label)
    await page.locator('#f-email').fill(email)
    await page.locator('#f-message').fill('本機測試・' + label + '，請勿寄出。')
  }

  await page.goto(site + '/works/ring/test-ring')
  await page.locator('.work-summary .btn-cta-outline').tap()
  // 第一次站內切頁需等待隔離 Next 開發伺服器編譯詢價頁。
  await expect(page.locator('.inquiry-work')).toContainText('測試用戒指', { timeout: 30000 })
  await expect(page.locator('#f-type')).toHaveValue('artwork')
  await submit.tap()
  await expect(page.locator('#f-name')).toBeFocused()
  assert.equal(api.rows.length, 0)
  await fill('作品', 'test@invalid')
  await submit.tap()
  await expect(page.locator('#f-email')).toBeFocused()
  await expect(page.locator('#inquiry-submit-error')).toContainText('電子郵件')
  assert.equal(api.rows.length, 0)
  await shot(page, 'inquiry-invalid-390')
  await fill('作品')
  api.delay = 800
  await submit.evaluate(button => { button.click(); button.click(); button.form.requestSubmit() })
  await expect(submit).toBeDisabled()
  await expect(submit).toHaveAttribute('aria-busy', 'true')
  await expect(heading).toBeFocused()
  api.delay = 0
  assert.equal(api.rows.length, 1)
  assert.equal(api.rows[0].workId, 'test-ring')
  await api.poll()
  assert.equal(api.inbox.length, 2)
  await shot(page, 'inquiry-received-390')
  await page.reload()
  await expect(page.getByText(/稍早已送出/)).toBeVisible()
  assert.equal(api.rows.length, 1)

  await page.goto(site + '/inquiry?workId=missing')
  await expect(page.getByText(/暫時無法確認作品/)).toBeVisible()
  await fill('一般')
  await page.route('**/api/inquiries', route => route.abort(), { times: 1 })
  await submit.tap()
  await expect(page.locator('#inquiry-submit-error')).toBeFocused()
  assert.equal(api.rows.length, 1)
  await expect(page.locator('#f-message')).toHaveValue(/本機測試・一般/)
  await submit.tap()
  await expect(heading).toBeVisible()
  assert.equal(api.rows[0].workId, null)
  assert.equal(api.rows[0].inquiryType, 'artwork')
  await api.poll()

  await page.goto(site + '/inquiry?workId=test-custom')
  await expect(page.locator('#f-type')).toHaveValue('custom')
  await fill('客製')
  // API 完成建單後才遺失回應，重整、重填與重送仍只新增一筆。
  api.delay = 16000
  await submit.tap()
  await expect(page.locator('#inquiry-submit-error')).toBeVisible({ timeout: 23000 })
  api.delay = 0
  assert.equal(api.rows.length, 3)
  works[1].status = 'archived'
  await page.reload()
  await expect(page.getByText(/上次送出結果尚未確認/)).toBeVisible()
  await expect(page.getByText(/沿用原作品編號核對/)).toBeVisible()
  await page.locator('#f-type').selectOption('custom')
  await shot(page, 'inquiry-retry-archived')
  await fill('客製')
  await submit.tap()
  await expect(heading).toBeVisible()
  assert.equal(api.rows.length, 3)
  assert.equal(api.rows[0].inquiryType, 'custom')
  assert.equal(api.rows[0].workId, 'test-custom')
  await api.poll()

  works[1].status = 'published'
  await page.reload()
  await expect(page.getByText(/稍早已送出/)).toBeVisible()
  await another.tap()
  await fill('中途下架')
  works[1].status = 'archived'
  await submit.tap()
  await expect(page.locator('#inquiry-submit-error')).toContainText('已無法選取')
  assert.equal(api.rows.length, 3)
  await expect(submit).toHaveText('改用一般詢價送出')
  await submit.tap()
  await expect(heading).toBeVisible()
  works[1].status = 'published'
  assert.equal(api.rows[0].workId, null)
  api.faults.mail = true
  for (let i = 0; i < 3; i++) await api.poll()
  api.faults.mail = false
  assert.equal(api.events.at(-1).status, 'failed')
  assert.equal(api.rows.length, 4)
  assert.equal(api.inbox.length, 6)

  const admin = await makePage(1280, 800)
  await api.authorize(admin, site)
  await admin.goto(site + '/admin/inquiries')
  await expect(admin.locator('tbody tr')).toHaveCount(4)
  await shot(admin, 'admin-new')
  const row = admin.locator('tr').filter({ hasText: '測試客戶・中途下架' })
  await row.getByRole('button').click()
  await expect(admin.getByText('寄送失敗')).toHaveCount(2)
  await shot(admin, 'admin-notification-failed')
  await admin.getByLabel('處理狀態', { exact: true }).selectOption('contacted')
  await admin.getByRole('button', { name: '標記已聯繫' }).click()
  await expect(row.locator('span')).toHaveText('已聯繫')
  await expect(admin.getByText(/未寄出回覆/)).toBeVisible()
  assert.equal(api.inbox.length, 6)
  assert.equal(api.rows[0].status, 'contacted')
  await shot(admin, 'admin-contacted')
  fs.writeFileSync(path.join(out, 'inbox.json'), JSON.stringify({
    testOnly: true, rows: api.rows.map(({ id, workId, inquiryType, status }) => ({ id, workId, inquiryType, status })),
    events: api.events.map(({ aggregateId, status, retryCount }) => ({ aggregateId, status, retryCount })),
    mail: api.inbox.map(({ to, subject, html }) => ({ to, subject, inquiryId: api.rows.find(r => html.includes(r.id))?.id })),
  }, null, 2))
  const mail = await makePage(820, 840)
  await mail.setContent(api.inbox[0].html)
  await shot(mail, 'inbox-studio')
  await mail.setContent(api.inbox[1].html)
  await shot(mail, 'inbox-confirmation')
  await Promise.all([page.close(), admin.close(), mail.close()])
}
