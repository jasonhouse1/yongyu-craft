import { test, expect } from '@playwright/test'
import sharp from 'sharp'

// 後台「新增作品」頁已改為多視角圖片管理器（WorkImagesManager）。
// 本測試對應該 UI，驗證：公開安全提示可見、真實上傳成功並可公開讀取、
// 偽造圖片被 415 拒絕且不新增縮圖、既有種子圖維持公開可讀。
// 全程走容器內真實 POST/GET，無正式 API/DB。
test('public product upload (multi-image manager): reminder, real upload, forged rejection, existing image', async ({ page, context, baseURL }, testInfo) => {
  await context.addCookies([{ name: 'admin_key', value: 'sec001-fixture-key-not-production', url: baseURL! }])
  await page.goto('/admin/works/new')
  const fonts = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter(font => font.status === 'loaded').map(font => font.family) })
  expect(fonts.some(font => font.includes('Noto'))).toBeTruthy()
  await testInfo.attach('loaded-fonts.json', { body: JSON.stringify(fonts), contentType: 'application/json' })

  // 公開上傳安全提示必須對管理者顯示。
  await expect(page.getByText('商品圖片上傳後可公開讀取。')).toBeVisible()

  const input = page.locator('input[type=file]')
  const pixels = Buffer.alloc(512 * 256 * 4)
  for (let y = 0; y < 256; y++) for (let x = 0; x < 512; x++) {
    const i = (y * 512 + x) * 4; pixels[i] = x % 16 < 2 ? 255 : 196; pixels[i + 1] = x % 16 < 2 ? 240 : 154; pixels[i + 2] = 90; pixels[i + 3] = x < 20 ? x * 12 : 255
  }

  const uploadedUrls: string[] = []
  for (const format of ['png', 'jpeg', 'webp'] as const) {
    const buffer = await sharp(pixels, { raw: { width: 512, height: 256, channels: 4 } }).toFormat(format).toBuffer()
    const response = page.waitForResponse(r => r.url().endsWith('/api/upload') && r.request().method() === 'POST')
    await input.setInputFiles({ name: `self-made-macro.${format}`, mimeType: `image/${format}`, buffer })
    const uploaded = await response
    expect(uploaded.status()).toBe(200)
    const returned = await uploaded.json()
    uploadedUrls.push(returned.url)
    const thumb = page.locator(`img[src="${returned.url}"]`).first()
    await expect(thumb).toBeVisible()
    await expect(thumb).toHaveJSProperty('naturalWidth', 512)
    // 上傳後的圖片可公開讀取。
    expect((await page.request.head(returned.url)).status()).toBe(200)
  }
  await expect(page.locator('img')).toHaveCount(uploadedUrls.length)

  // 偽造副檔名、實際非圖片的位元組：必須被 415 拒絕、顯示錯誤、且不新增縮圖。
  const rejected = page.waitForResponse(r => r.url().endsWith('/api/upload') && r.request().method() === 'POST')
  await input.setInputFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('<html>invalid image</html>') })
  expect((await rejected).status()).toBe(415)
  await expect(page.getByText('僅接受實際格式相符的')).toBeVisible()
  await expect(page.locator('img')).toHaveCount(uploadedUrls.length)

  // 既有種子圖維持公開可讀。
  const existing = await page.request.get('/images/works/lumiere-ring/main.png')
  expect(existing.status()).toBe(200)

  await page.screenshot({ path: testInfo.outputPath('public-product-uploader.png'), fullPage: true })
})
