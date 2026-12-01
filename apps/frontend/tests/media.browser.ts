import { test, expect } from '@playwright/test'
import sharp from 'sharp'

test('public product upload: select, drag/drop, preview, error preserves value, existing image', async ({ page, context, baseURL }, testInfo) => {
  await context.addCookies([{ name: 'admin_key', value: 'sec001-fixture-key-not-production', url: baseURL! }])
  // This is a real admin form and real POST/GET, with no production API/DB.
  await page.goto('/admin/works/new')
  const fonts=await page.evaluate(async()=>{await document.fonts.ready;return [...document.fonts].filter(font=>font.status==='loaded').map(font=>font.family)})
  expect(fonts.some(font=>font.includes('Noto'))).toBeTruthy()
  await testInfo.attach('loaded-fonts.json',{body:JSON.stringify(fonts),contentType:'application/json'})
  await expect(page.getByText('商品圖片上傳後可公開讀取。')).toBeVisible()
  const input = page.locator('input[type=file]')
  const pixels = Buffer.alloc(512*256*4)
  for(let y=0;y<256;y++) for(let x=0;x<512;x++) {
    const i=(y*512+x)*4; pixels[i]=x%16<2?255:196; pixels[i+1]=x%16<2?240:154; pixels[i+2]=90; pixels[i+3]=x<20?x*12:255
  }
  for (const format of ['png','jpeg','webp'] as const) {
    const buffer = await sharp(pixels,{ raw:{width:512,height:256,channels:4} }).toFormat(format).toBuffer()
    const response = page.waitForResponse(r => r.url().endsWith('/api/upload') && r.request().method()==='POST')
    await input.setInputFiles({name:`self-made-macro.${format}`,mimeType:`image/${format}`,buffer})
    const uploaded=await response
    expect(uploaded.status()).toBe(200)
    const returned=await uploaded.json()
    const preview=page.locator('img[alt=preview]')
    await expect(preview).toHaveAttribute('src',returned.url)
    await expect(preview).toBeVisible()
    await expect(preview).toHaveJSProperty('naturalWidth',512)
    const url=await preview.getAttribute('src')
    expect((await page.request.head(url!)).status()).toBe(200)
  }
  const previous = await page.locator('img[alt=preview]').getAttribute('src')
  const rejected=page.waitForResponse(r=>r.url().endsWith('/api/upload'))
  await input.setInputFiles({name:'fake.png',mimeType:'image/png',buffer:Buffer.from('<html>invalid image</html>')})
  expect((await rejected).status()).toBe(415)
  await expect(page.locator('img[alt=preview]')).toHaveAttribute('src',previous!)
  await expect(page.getByText('僅接受實際格式相符的')).toBeVisible()
  const png=await sharp(pixels,{raw:{width:512,height:256,channels:4}}).png().toBuffer()
  const transfer=await page.evaluateHandle(({bytes})=>{
    const transfer=new DataTransfer();transfer.items.add(new File([new Uint8Array(bytes)],'drop.png',{type:'image/png'}));return transfer
  },{bytes:[...png]})
  const dropped=page.waitForResponse(r=>r.url().endsWith('/api/upload'))
  await page.getByText('點擊或拖曳上傳圖片').dispatchEvent('drop',{dataTransfer:transfer})
  const droppedResponse=await dropped
  expect(droppedResponse.status()).toBe(200)
  await expect(page.locator('img[alt=preview]')).toHaveAttribute('src',(await droppedResponse.json()).url)
  await expect(page.locator('img[alt=preview]')).toHaveJSProperty('naturalWidth',512)
  await page.screenshot({path:testInfo.outputPath('public-product-uploader.png'),fullPage:true})
  const old = await page.request.get('/images/works/lumiere-ring/main.png')
  expect(old.status()).toBe(200)
  // Macro inspection artifact at 4x; manufactured fixture, not an actual product.
  await page.goto((await page.locator('img[alt=preview]').getAttribute('src'))!)
  await page.evaluate(()=>{document.querySelector('img')!.style.width='2048px'})
  await page.screenshot({path:testInfo.outputPath('synthetic-macro-4x.png')})
})
