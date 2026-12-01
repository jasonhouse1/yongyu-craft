import { test, expect } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/campaigns/active', route => route.fulfill({ json: { campaign: null } }))
})

async function openGuide(page) {
  await page.goto('/guides')
  await expect(page.getByRole('heading', { name: '戒圍與珠寶保養指南', exact: true })).toBeVisible()
  await expect(page).toHaveTitle(/戒圍與珠寶保養指南/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-TW')
  await page.evaluate(async () => { await document.fonts.ready })
}
async function overflow(page) {
  return page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth,
    offenders: [...document.querySelectorAll('main *, footer *')].filter(node => {
      const rect = node.getBoundingClientRect(); const style = getComputedStyle(node)
      return style.display !== 'none' && rect.width > 0 && (rect.right > innerWidth + 1 || rect.left < -1) && !node.className?.toString().includes('skipLink')
    }).map(node => node.tagName + '.' + node.className).slice(0, 8),
  }))
}

for (const width of [375, 390, 768, 1440]) test(`reading layout at ${width}px and renderer zoom 200%`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 })
  await openGuide(page)
  const normal = await overflow(page)
  expect(normal.scroll).toBeLessThanOrEqual(normal.width + 1)
  expect(normal.offenders).toEqual([])
  await expect(page.getByRole('table')).toHaveCount(2)
  await expect(page.locator('table caption')).toHaveCount(2)
  await expect(page.locator('table th[scope="col"]')).toHaveCount(4)
  const headings = await page.locator('main h1, main h2, main h3').evaluateAll(nodes => nodes.map(node => Number(node.tagName[1])))
  expect(headings[0]).toBe(1)
  for (let index = 1; index < headings.length; index++) expect(headings[index] - headings[index - 1]).toBeLessThanOrEqual(1)
  await page.screenshot({ path: info.outputPath(`guide-${width}-viewport.png`) })
  await page.screenshot({ path: info.outputPath(`guide-${width}.png`), fullPage: true })
  await page.evaluate(() => { document.documentElement.style.zoom = '2' })
  const zoomed = await overflow(page)
  expect(zoomed.scroll).toBeLessThanOrEqual(zoomed.width + 1)
  expect(zoomed.offenders).toEqual([])
  await page.screenshot({ path: info.outputPath(`guide-${width}-zoom-200.png`), fullPage: true })
})

test('200% equivalent reflow, keyboard skip, anchors and CTA', async ({ page, browser }) => {
  await openGuide(page)
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: '跳至戒圍指南' })).toBeFocused()
  await expect(page.getByRole('link', { name: '跳至戒圍指南' })).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Enter')
  await expect(page.locator('#ring-size')).toBeFocused()
  await page.getByRole('navigation', { name: '指南目錄' }).getByRole('link', { name: /日常保養/ }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('#care')).toBeFocused()
  const links = page.getByRole('link', { name: '詢問尺寸與保養', exact: true })
  await expect(links).toHaveCount(2)
  await expect(links.first()).toHaveAttribute('href', '/inquiry')
  await links.first().click()
  await expect(page).toHaveURL(/\/inquiry$/)
  const context = await browser.newContext({ viewport: { width: 720, height: 450 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
  try {
    const reflow = await context.newPage()
    await reflow.route('**/api/campaigns/active', route => route.fulfill({ json: { campaign: null } }))
    await reflow.goto(new URL('/guides', page.url()).href)
    expect((await overflow(reflow)).scroll).toBeLessThanOrEqual(721)
  } finally { await context.close() }
})

test('computed text contrast is at least 4.5 including inherited footer', async ({ page }, info) => {
  await openGuide(page)
  const result = await page.evaluate(() => {
    const rgba = color => { const numbers = color.match(/[\d.]+/g)?.map(Number) ?? []; return [numbers[0] ?? 0, numbers[1] ?? 0, numbers[2] ?? 0, numbers[3] ?? 1] }
    const blend = (front, back) => [0, 1, 2].map(index => front[index] * front[3] + back[index] * (1 - front[3]))
    const luminance = color => color.slice(0, 3).map(value => { const s = value / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0)
    const failures = []; let count = 0; let minimum = 100
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) {
      const text = walk.currentNode; const parent = text.parentElement
      if (!text.textContent.trim() || !parent?.closest('main, footer') || parent.closest('script, style')) continue
      const rect = parent.getBoundingClientRect(); const style = getComputedStyle(parent)
      if (!rect.width || !rect.height || style.visibility === 'hidden') continue
      let background = [255, 255, 255]
      const ancestors = []; for (let node = parent; node; node = node.parentElement) ancestors.unshift(node)
      for (const node of ancestors) background = blend(rgba(getComputedStyle(node).backgroundColor), background)
      const foreground = blend(rgba(style.color), background)
      const values = [luminance(foreground), luminance(background)].sort((a, b) => a - b)
      const contrast = (values[1] + 0.05) / (values[0] + 0.05)
      count++; minimum = Math.min(minimum, contrast)
      if (contrast < 4.5) failures.push({ tag: parent.tagName, text: text.textContent.trim().slice(0, 30), contrast })
    }
    return { count, minimum, failures }
  })
  expect(result.count).toBeGreaterThan(50)
  expect(result.failures).toEqual([])
  await writeFile(info.outputPath('contrast.json'), JSON.stringify(result, null, 2))
})

test('guide adds no API, storage, cookie or input tracking beyond shared campaign request', async ({ page, context }) => {
  const api = []; const unexpected = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (['fetch', 'xhr'].includes(request.resourceType()) && url.pathname.startsWith('/api/')) api.push(url.pathname)
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) unexpected.push(url.hostname)
  })
  await openGuide(page)
  await page.locator('#sources').scrollIntoViewIfNeeded()
  await expect(page.locator('main input, main textarea, main form, main iframe, main img, main canvas')).toHaveCount(0)
  expect((await context.cookies()).length).toBe(0)
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
  expect(api).toEqual(['/api/campaigns/active'])
  expect(unexpected).toEqual([])
})

test('reduced motion is static; normal hover remains usable and fonts genuinely load', async ({ page }) => {
  await openGuide(page)
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
  await expect(page.locator('main header')).toHaveCSS('animation-name', 'none')
  const fonts = await page.evaluate(() => ({ loaded: [...new Set([...document.fonts].filter(face => face.status === 'loaded').map(face => face.family))],
    body: getComputedStyle(document.querySelector('main')).fontFamily.split(',')[0],
    heading: getComputedStyle(document.querySelector('h1')).fontFamily.split(',')[0],
  }))
  console.log('Font verification:', JSON.stringify(fonts))
  const family = value => value.replaceAll(/["'\s_]/g, '').toLowerCase()
  expect(family(fonts.body)).toContain('notosanstc')
  expect(family(fonts.heading)).toContain('notoseriftc')
  for (const expected of [fonts.body, fonts.heading]) expect(fonts.loaded.some(name => family(name) === family(expected) && !/fallback/i.test(name))).toBeTruthy()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const button = page.getByRole('link', { name: '詢問尺寸與保養', exact: true }).first()
  await button.hover()
  await expect(button).toHaveCSS('color', 'rgb(8, 7, 6)')
})

test('static guide remains readable without JavaScript', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, reducedMotion: 'reduce' })
  try {
    const page = await context.newPage(); await page.goto(baseURL + '/guides')
    await expect(page.getByRole('heading', { name: '戒圍與珠寶保養指南', exact: true })).toBeVisible()
    await expect(page.locator('#care')).toBeVisible()
    const opacity = await page.locator('main').evaluate(node => { let value = 1; for (let item = node; item; item = item.parentElement) value *= Number(getComputedStyle(item).opacity); return value })
    expect(opacity).toBe(1)
  } finally { await context.close() }
})

test('black and white print layout, semantic tables and actual A4 PDF', async ({ page }, info) => {
  await page.setViewportSize({ width: 794, height: 1123 })
  await openGuide(page); await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('navigation', { name: '指南目錄' })).toBeHidden()
  await expect(page.locator('footer')).toBeHidden()
  await expect(page.locator('main')).toHaveCSS('color', 'rgb(0, 0, 0)')
  await expect(page.locator('table tbody tr').first()).toHaveCSS('break-inside', 'avoid')
  const measured = await overflow(page)
  expect(measured.scroll).toBeLessThanOrEqual(measured.width + 1)
  await page.screenshot({ path: info.outputPath('guide-print.png'), fullPage: true })
  const pdf = await page.pdf({ path: info.outputPath('guide-a4.pdf'), format: 'A4', printBackground: false,
    margin: { top: '16mm', right: '16mm', bottom: '16mm', left: '16mm' } })
  expect(pdf.subarray(0, 4).toString()).toBe('%PDF')
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length
  expect(pages).toBeGreaterThan(1); expect(pages).toBeLessThan(9)
  await mkdir(info.outputDir, { recursive: true })
  await writeFile(info.outputPath('print.json'), JSON.stringify({ pages, blackText: true, tables: 2, marginMm: 16 }, null, 2))
})
