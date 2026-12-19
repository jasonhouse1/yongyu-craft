import assert from 'node:assert/strict'
import { expect } from '@playwright/test'

export async function swipe(page, cdp, selector, direction) {
  // 連續瞬送 touchMove 會觸發 Chromium 慣性捲動，下一次點按只會停止捲動。
  // 模擬指尖移動的節奏，並在終點停留一拍再放開，保留原生 click 的驗收。
  const stepMs = 60
  const { x, y, width, height } = await page.locator(selector).boundingBox()
  const points = n => [{ x: x + width * (0.5 + n * direction), y: y + height * 0.5 }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(-0.24) })
  for (const n of [-0.1, 0, 0.12, 0.24]) {
    await page.waitForTimeout(stepMs)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(n) })
  }
  await page.waitForTimeout(stepMs)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

export default async function ({ site, makePage, shot }) {
  const route = site + '/works/ring/'
  for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1280, 800]]) {
    const mobile = width <= 768
    const page = await makePage(width, height, mobile)
    // 同一頁共用同一個觸控工作階段，用連續五個時間點模擬指尖移動。
    const cdp = await page.context().newCDPSession(page)
    await page.goto(route + 'test-ring')
    const main = page.locator('.work-media > .work-stage .work-photo')
    const dialog = page.getByRole('dialog')
    const enlarged = dialog.locator('img')
    const current = main.locator('img')
    await expect(current).not.toHaveJSProperty('naturalWidth', 0)
    await expect(page.locator('.work-summary .btn-cta-outline')).toBeInViewport({ ratio: 1 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
    await shot(page, 'gallery-' + width)
    if (mobile) {
      await swipe(page, cdp, '.work-media > .work-stage', -1)
      await expect(current).toHaveAttribute('src', /angle-side/)
      await expect(dialog).toBeHidden()
      await expect(current).not.toHaveJSProperty('naturalWidth', 0)
      await main.tap()
    } else {
      const bounds = await main.boundingBox()
      await page.mouse.move(bounds.x + bounds.width * 0.65, bounds.y + bounds.height * 0.6)
      await expect(current).toHaveAttribute('style', /scale\(2\.5\)/)
      await shot(page, 'gallery-hover')
      await page.getByRole('button', { name: /查看第 1 張/ }).focus()
      await page.keyboard.press('ArrowRight')
      const second = page.getByRole('button', { name: /查看第 2 張/ })
      await expect(second).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(current).toHaveAttribute('src', /angle-side/)
      await main.focus()
      await page.keyboard.press('Enter')
    }
    await expect(dialog).toBeVisible()
    await expect(enlarged).toHaveAttribute('src', /angle-side/)
    await expect(dialog.getByRole('button', { name: '關閉' })).toBeFocused()
    if (mobile) {
      await swipe(page, cdp, 'dialog .work-stage', -1)
      await expect(enlarged).toHaveAttribute('src', /detail-1/)
      await enlarged.tap()
      await expect(enlarged).toHaveAttribute('style', /scale\(2\.5\)/)
      const previous = await enlarged.getAttribute('style')
      await swipe(page, cdp, 'dialog .work-stage', 1)
      await expect(enlarged).toHaveAttribute('src', /detail-1/)
      assert.notEqual(await enlarged.getAttribute('style'), previous)
      await shot(page, 'gallery-zoom-' + width)
      await dialog.getByRole('button', { name: '下一張' }).tap()
      await expect(enlarged).toHaveAttribute('src', /main.png/)
      await dialog.getByRole('button', { name: '關閉' }).tap()
    } else {
      await page.keyboard.press('ArrowRight')
      await expect(enlarged).toHaveAttribute('src', /detail-1/)
      const photo = dialog.getByRole('button', { name: '放大照片' })
      await photo.focus()
      await page.keyboard.press('Enter')
      await expect(enlarged).toHaveAttribute('style', /scale\(2\.5\)/)
      const beforePan = await enlarged.getAttribute('style')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowDown')
      await expect(enlarged).not.toHaveAttribute('style', beforePan)
      await expect(enlarged).toHaveAttribute('src', /detail-1/)
      await page.keyboard.press('Enter')
      await expect(enlarged).toHaveAttribute('style', /scale\(1\)/)
      await page.keyboard.press('Escape')
    }
    await expect(dialog).toBeHidden()
    await expect(main).toBeFocused()
    await page.getByRole('button', { name: '播放影片' }).click()
    await expect(page.getByText(/影片暫時無法播放/)).toBeVisible({ timeout: 15000 })
    await expect(current).not.toHaveJSProperty('naturalWidth', 0)
    await shot(page, 'gallery-fallback-' + width)
    await page.goto(route + 'test-empty')
    await expect(page.getByText('尚無作品照片')).toBeVisible()
    await expect(page.locator('.work-media')).toHaveCount(0)
    await expect(page.locator('.work-summary .btn-cta-outline')).toBeInViewport({ ratio: 1 })
    await shot(page, 'gallery-empty-' + width)
    await page.goto(route + 'test-broken')
    await expect(page.getByText('作品照片暫時無法顯示')).toBeVisible()
    await expect(page.locator('.work-summary .btn-cta-outline')).toBeInViewport({ ratio: 1 })
    if (!mobile) {
      await page.goto(route + 'test-single')
      await main.focus()
      await page.keyboard.press('Enter')
      await dialog.getByRole('button', { name: '放大照片' }).focus()
      await page.keyboard.press('Enter')
      for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight')
      const edge = await enlarged.getAttribute('style')
      assert.doesNotMatch(edge, /translate\(0px, 0px\)/)
      await page.keyboard.press('ArrowRight')
      await expect(enlarged).toHaveAttribute('style', edge)
      await expect(enlarged).toHaveAttribute('src', /angle-side/)
      await page.keyboard.press('Escape')
      await expect(main).toBeFocused()
    }
    await page.close()
    console.log('圖廊通過', width)
  }
}
