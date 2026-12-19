import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect } from '@playwright/test'
import { tsImport } from 'tsx/esm/api'
import { swipe } from './gallery.mjs'
import { syntheticMedia } from './synthetic-media.mjs'

const stage = '.work-media > .work-stage'

async function exerciseGallery({ site, makePage, shot }, work, touch) {
  const width = touch ? 390 : 1280
  const page = await makePage(width, touch ? 844 : 800, touch)
  const seen = []
  page.on('response', response => {
    const url = new URL(response.url())
    if (url.pathname.startsWith('/media/')) seen.push({
      url: url.pathname + url.search, code: response.status(), cache: response.headers()['cache-control'],
    })
  })
  await page.goto(site + '/works/ring/' + work.id)
  const main = page.locator(stage + ' .work-photo')
  const img = main.locator('img')
  const thumbs = page.locator('[data-photo-thumb] img')
  await expect(thumbs).toHaveCount(3)
  await expect(img).toHaveAttribute('src', work.coverImage)
  await expect(img).toHaveJSProperty('naturalWidth', 960, { timeout: 30000 })
  await expect.poll(() => thumbs.evaluateAll(nodes => nodes.every(n => n.naturalWidth === 960))).toBe(true)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
  if (touch) {
    const cdp = await page.context().newCDPSession(page)
    await swipe(page, cdp, stage, -1)
    await expect(img).toHaveAttribute('src', work.images[0].url)
    await main.tap()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await swipe(page, cdp, 'dialog .work-stage', -1)
    const enlarged = dialog.locator('img')
    await expect(enlarged).toHaveAttribute('src', work.images[1].url)
    await expect(enlarged).toHaveJSProperty('naturalWidth', 960)
    await enlarged.tap()
    await expect(enlarged).toHaveAttribute('style', /scale\(2\.5\)/)
    await shot(page, 'synthetic-mobile')
    await dialog.getByRole('button', { name: '關閉' }).tap()
    await expect(dialog).toBeHidden()
  } else {
    const box = await main.boundingBox()
    for (const side of [0.4, 0.6]) {
      await page.mouse.move(box.x + box.width * side, box.y + box.height / 2)
      await expect.poll(() => img.evaluate(node => {
        const matrix = new DOMMatrix(getComputedStyle(node).transform)
        return [matrix.a, Math.sign(matrix.e)]
      })).toEqual([2.5, side < 0.5 ? 1 : -1])
    }
    await shot(page, 'synthetic-desktop')
  }
  await page.getByRole('button', { name: '播放影片' }).click()
  const video = page.locator(stage + ' video')
  await expect(video).toHaveAttribute('src', work.videoUrl)
  await page.waitForFunction(() => {
    const v = document.querySelector('.work-stage video')
    return v && !v.error && v.videoWidth === 480 && v.videoHeight === 320 &&
      v.currentTime > 0.25 && v.getVideoPlaybackQuality().totalVideoFrames >= 3
  })
  const playback = await video.evaluate(v => ({ seconds: v.currentTime, frames: v.getVideoPlaybackQuality().totalVideoFrames }))
  await shot(page, 'synthetic-video-' + width)
  for (const url of [work.coverImage, ...work.images.map(i => i.url), work.videoUrl]) {
    assert.ok(seen.some(entry => entry.url === url && [200, 206].includes(entry.code)))
  }
  assert.ok(seen.every(entry => [200, 206].includes(entry.code) && entry.cache?.includes('no-store')))
  console.log('PASS 合成圖廊與影片', width, playback, '媒體 HTTP', seen.map(entry => entry.code))
  return page
}

export async function setupLiveMedia(dir, work) {
  const { createMediaGate, mediaRevision } = await tsImport('../../../backend/src/modules/work/media-authority.ts', import.meta.url)
  const history = []
  const db = { async $queryRaw() { return history } }
  const storage = path.join(dir, 'synthetic-only')
  mkdirSync(storage, { mode: 0o700 })
  let policy = createMediaGate(null)
  let row
  let checks = 0
  return {
    env: { MEDIA_STORAGE_DIR: storage },
    async resolve(route, reply) {
      checks++
      const decision = await policy.resolve(db, route.slice('/api/works'.length), async ids => ids.includes(row.id) ? [row] : [])
      return decision ? reply(decision) : reply({}, 404)
    },
    async check(context) {
      const generator = await context.makePage(640, 480)
      const files = await syntheticMedia(generator)
      await generator.close()
      assert.equal(files[3].toString('ascii', 4, 8), 'ftyp')
      const approvals = files.map((bytes, i) => {
        const filename = randomUUID() + (i === 3 ? '.mp4' : '.webp')
        writeFileSync(path.join(storage, filename), bytes, { flag: 'wx' })
        return { workId: work.id, url: '/media/' + filename, sha256: createHash('sha256').update(bytes).digest('hex'),
          kind: i === 3 ? 'video' : 'image', scope: 'public-work', approvedBy: '隔離合成測試', approvedAt: '2020-01-01T00:00:00.000Z' }
      })
      row = { id: work.id, status: 'published', coverImage: approvals[0].url,
        images: approvals.slice(1, 3).map(({ url }) => ({ url })), videoUrl: approvals[3].url }
      async function apply(withdrawals) {
        const source = { version: 1, revision: history.length + 1, approvals, withdrawals }
        history.unshift(mediaRevision(source).binding)
        // 撤回時刻意留下舊副本，僅主庫的版本前進。
        if (history.length === 1) policy = createMediaGate(source)
        // 完整重建 DTO，避免沿用前一個版本可選的影片欄位。
        delete work.videoUrl
        Object.assign(work, { titleZh: '隔離合成測試・非販售作品' }, (await policy.projector(db))(row))
      }
      await apply([])
      const desktop = await exerciseGallery(context, work, false)
      const mobile = await exerciseGallery(context, work, true)
      const before = checks
      const detail = context.site + '/works/ring/' + work.slug
      const documents = async (visible) => {
        for (const headers of [{}, { RSC: '1' }, { RSC: '1', 'Next-Router-Prefetch': '1' }]) {
          const response = await fetch(detail, { headers, redirect: 'error', cache: 'no-store' })
          assert.equal(response.status, 200)
          assert.match(response.headers.get('content-type'), headers.RSC ? /text\/x-component/ : /text\/html/)
          const body = await response.text()
          if (!headers['Next-Router-Prefetch'] && visible) assert.ok(body.includes(approvals[0].url))
          if (!visible) for (const { url, sha256 } of approvals) {
            assert.ok(!body.includes(url) && !body.includes(sha256))
          }
        }
      }
      await documents(true)
      this.legacy = true
      try {
        await documents(false)
        assert.equal((await fetch(context.site + approvals[0].url)).status, 404)
      } finally {
        this.legacy = false
      }
      await apply(approvals.map(({ url, sha256 }) => ({ url, sha256, withdrawnAt: new Date().toISOString(), reason: '隔離撤回測試' })))
      await documents(false)
      console.log('PASS 已核准、舊版後端、撤回後舊清冊的詳情 HTML、RSC 與預取')
      for (const page of [desktop, mobile]) {
        const results = await page.evaluate(async entries => {
          const results = []
          for (const { url, sha256 } of entries) {
            for (const target of [url, url + '?v=' + sha256]) {
              for (const init of [{}, { method: 'HEAD' }, { headers: { Range: 'bytes=1-8' } }]) {
                const r = await fetch(target, { ...init, cache: 'no-store', redirect: 'error' })
                results.push([r.status, r.headers.get('cache-control'), r.headers.get('content-range')])
                await r.arrayBuffer()
              }
            }
          }
          return results
        }, approvals)
        assert.equal(results.length, 24)
        for (const [status, cache, range] of results) {
          assert.equal(status, 404)
          assert.match(cache, /no-store/)
          assert.equal(range, null)
        }
        await page.reload()
        await expect(page.getByText('尚無作品照片')).toBeVisible()
        await expect(page.locator('.work-media, video, meta[property="og:image"]')).toHaveCount(0)
        await page.close()
      }
      assert.ok(checks - before >= 48)
      console.log('PASS 撤回後 48 次新請求皆拒絕，兩個視窗重載均無圖／影片')
    },
  }
}
