import { expect } from '@playwright/test'
import assert from 'node:assert/strict'

export default async function ({ site, api, works, makePage }) {
  const work = works[1]
  for (const afterReload of ['archived', 'published']) {
    work.status = 'published'
    const page = await makePage(390, 844)
    const initialRows = api.rows.length
    const initialEvents = api.events.length
    const submit = page.locator('button[type=submit]')
    const fill = async () => {
      await page.locator('#f-name').fill('測試重整')
      await page.locator('#f-email').fill('retry@example.test')
      await page.locator('#f-message').fill('測試一般詢價')
    }
    await page.goto(site + '/inquiry?workId=' + work.slug)
    await expect(page.locator('.inquiry-work')).toContainText(work.titleZh)
    await fill()
    work.status = 'archived'
    await submit.click()
    await expect(submit).toHaveText('改用一般詢價送出')

    await page.route('**/api/inquiries', async route => {
      if (route.request().method() !== 'POST') return route.fallback()
      const response = await route.fetch()
      assert.equal(response.status(), 201)
      await route.abort()
    }, { times: 1 })
    await submit.click()
    await expect(page.locator('#inquiry-submit-error')).toContainText('暫時無法確認')
    assert.equal(api.rows.length, initialRows + 1)
    const original = api.rows[0].id
    assert.equal(api.rows[0].workId, null)

    work.status = afterReload
    await page.reload()
    await expect(page.locator('.inquiry-work')).toHaveText('一般詢價')
    await expect(page.locator('#f-type')).toHaveValue('artwork')
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify(sessionStorage)), /retry@example\.test|測試重整|測試一般詢價/)
    await fill()
    await submit.click()
    await expect(page.getByRole('heading', { name: '詢價已送出' })).toBeVisible()
    assert.equal(api.rows[0].id, original)
    assert.equal(api.rows.length, initialRows + 1)
    assert.equal(api.events.length, initialEvents + 2)
    await page.close()
  }
}
