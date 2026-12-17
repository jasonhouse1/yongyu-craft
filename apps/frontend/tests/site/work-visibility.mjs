import { expect } from '@playwright/test'

export default async function ({ site, works, makePage }) {
  const work = works[0]
  const page = await makePage(390, 844)
  await page.addInitScript(() => {
    localStorage.setItem('yyc_member_token', 'TEST-ONLY')
    localStorage.setItem('yyc_member_data', JSON.stringify({ name: '測試會員' }))
  })
  const detail = '/works/ring/' + work.id
  const count = page.locator('main a[href="/member/favorites"]')
  const publishedName = work.titleZh
  try {
    await page.goto(site + detail)
    await expect(page.getByRole('heading', { name: publishedName })).toBeVisible()
    await page.goto(site + '/member/favorites')
    await expect(page.getByText(publishedName, { exact: true })).toBeVisible()
    await page.goto(site + '/member')
    await expect(count).toContainText(/3\s*件/)

    work.status = 'archived'
    work.titleZh = '測試未公開改稿'
    await page.reload()
    await expect(count).toContainText(/2\s*件/)
    await page.goto(site + '/member/favorites')
    await expect(page.getByRole('button', { name: /取消收藏/ })).toHaveCount(2)
    await expect(page.getByText(publishedName, { exact: true })).toHaveCount(0)
    await expect(page.getByText(work.titleZh, { exact: true })).toHaveCount(0)
    await page.goto(site + '/works')
    await expect(page.getByText(works[1].titleZh, { exact: true })).toBeVisible()
    await expect(page.getByText(publishedName, { exact: true })).toHaveCount(0)
    await expect(page.getByText(work.titleZh, { exact: true })).toHaveCount(0)
    await page.goto(site + detail)
    await expect(page.getByText(/could not be found/i)).toBeVisible()
    await expect(page.getByText(work.titleZh, { exact: true })).toHaveCount(0)
    await page.goto(site + '/inquiry?workId=' + work.id)
    await expect(page.getByText(/暫時無法確認作品/)).toBeVisible()
    await expect(page.getByText(work.titleZh, { exact: true })).toHaveCount(0)
  } finally {
    work.status = 'published'
    work.titleZh = publishedName
    await page.close()
  }
}
