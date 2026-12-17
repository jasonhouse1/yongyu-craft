const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { expect } = require('@playwright/test')

module.exports = async function ({ site, makePage, shot, out }) {
  const results = []
  for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1280, 800]]) {
    const page = await makePage(width, height, width < 800)
    await page.addInitScript(() => {
      if (location.pathname !== '/member/favorites') return
      localStorage.setItem('yyc_member_token', 'TEST-ONLY')
      localStorage.setItem('yyc_member_data', JSON.stringify({ name: '測試會員' }))
    })
    for (const [name, route] of Object.entries({
      home: '/', catalogue: '/works', favorites: '/member/favorites', contact: '/contact', form: '/inquiry',
    })) {
      await page.goto(site + route)
      if (name === 'home') await expect(page.locator('.hero-split')).toBeVisible({ timeout: 15000 })
      if (['home', 'catalogue', 'favorites'].includes(name)) {
        const card = page.locator('a[href="/works/ring/test-ring"]')
        await expect(card).toHaveCount(1, { timeout: 15000 })
        await expect(card.locator('img')).not.toHaveJSProperty('naturalWidth', 0)
        await expect(page.locator('.works-card-fallback')).toHaveCount(1)
        if (name !== 'favorites') await expect(card).toContainText('洽詢價格')
        else {
          await expect(card).toContainText('戒指')
          const nav = page.getByRole('navigation', { name: '會員導覽' })
          assert.ok((await nav.boundingBox()).height < 75, '會員導覽不應擠成多行')
          assert.ok((await page.getByRole('button', { name: /取消收藏/ }).first().boundingBox()).height >= 44)
        }
        if (name === 'home') await card.scrollIntoViewIfNeeded()
      }
      if (name === 'contact') {
        await expect(page.locator('main a[href="/inquiry"]')).toBeInViewport({ ratio: 1 })
        await expect(page.locator('main a[href^="mailto:"],main a[href^="https:"],main a[href^="tel:"]')).toHaveCount(0)
      }
      if (name === 'form') {
        await expect(page.locator('#f-type option:checked')).toHaveText('一般詢價')
        const sizes = await page.locator('form input,form select,form textarea,form button').evaluateAll(controls =>
          controls.map(c => Math.round(c.getBoundingClientRect().height)))
        assert.ok(sizes.length === 6 && sizes.every(h => h >= 44), sizes.join(','))
        await page.locator('#f-name').focus()
        for (const selector of ['#f-email','#f-phone','#f-type','#f-message','button[type="submit"]']) {
          await page.keyboard.press('Tab')
          await expect(page.locator(selector)).toBeFocused()
        }
        await page.evaluate(() => window.scrollTo(0, 0))
      }
      await page.waitForTimeout(650)
      const metrics = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - innerWidth,
        navBottom: Math.round(document.querySelector('nav')?.getBoundingClientRect().bottom || 0),
        titleTop: Math.round(document.querySelector('main h1')?.getBoundingClientRect().top || 0),
      }))
      results.push({ name, width, height, ...metrics })
      if (width !== 768) await shot(page, name + '-' + width)
      console.log(name, width, metrics)
    }
    await page.close()
  }
  fs.writeFileSync(path.join(out, 'regression.json'), JSON.stringify(results, null, 2))
  assert.deepEqual(results.filter(r => r.overflow > 0 || (r.name !== 'home' && r.titleTop < r.navBottom)), [])
}
