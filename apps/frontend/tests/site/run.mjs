import { fileURLToPath } from 'node:url'
// 在 apps/frontend 執行 node tests/site/run.mjs。只使用本機 Next、Edge 與合成資料。
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { chromium } from '@playwright/test'
import { inquiryFixture } from './inquiry-fixture.mjs'

const checkRsc = process.argv.length === 3 && process.argv[2] === 'media-rsc'
const checkLive = process.argv.length === 3 && process.argv[2] === 'media-live'
const controlledMedia = checkRsc || checkLive
const here = path.dirname(fileURLToPath(import.meta.url))
const frontend = path.resolve(here, '../..')
const round = ['4', '5', '6'].includes(process.env.SITE_CHECK_ROUND) ? process.env.SITE_CHECK_ROUND : '3'
const out = path.resolve(frontend, '../../.hub', controlledMedia ? 'hardening-03' : 'round-' + round + '-checks')
fs.mkdirSync(out, { recursive: true })
const dir = fs.mkdtempSync(path.join(out, 'next-'))
process.env.TEMP = process.env.TMP = process.env.TMPDIR = out
const host = '127.0.0.1'
const origin = port => 'http://' + host + ':' + port
const image = name => '/images/works/lumiere-ring/' + name + '.png'
const work = {
  id: 'test-ring', titleZh: '測試用戒指', categoryId: 'ring', slug: 'test-ring',
  status: 'published', materials: ['材質測試'], techniques: ['工法測試'], priceType: 'inquiry',
  videoUrl: '/videos/test-only-unavailable.mp4', currency: 'TWD', isAvailable: true, isCustomizable: false, coverImage: image('main'),
  images: ['angle-side', 'detail-1'].map((name, i) => ({
    id: String(i), sortOrder: i, url: image(name), altZh: '測試視角 ' + (i + 2),
  })),
  descriptionZh: '僅供本機測試，圖片未經實拍授權確認，非販售作品。',
}
const works = [work, { ...work, id: 'test-custom', slug: 'test-custom-slug', titleZh: '測試用客製戒指', isAvailable: false, isCustomizable: true },
  { ...work, id: 'test-empty', slug: 'test-empty', titleZh: '測試用缺圖作品', coverImage: image('detail-2'), images: [], videoUrl: '/videos/lumiere-hero.mp4' },
  { ...work, id: 'test-broken', slug: 'test-broken', titleZh: '測試用損壞圖片', coverImage: '/missing.png', images: [] },
  { ...work, id: 'test-single', slug: 'test-single', coverImage: image('angle-side'), images: [] }]
const api = inquiryFixture(works)
let site
let media
const service = http.createServer(async (req, res) => {
  if (req.headers.origin && req.headers.origin !== site) { res.writeHead(403); res.end(); return }
  res.setHeader('Access-Control-Allow-Origin', site)
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Idempotency-Key, X-Admin-Key, Authorization')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS')
  res.setHeader('Content-Type', 'application/json')
  function reply(body, status = 200) { res.writeHead(status); res.end(JSON.stringify(body)) }
  if (req.method === 'OPTIONS') return reply({})
  const url = new URL(req.url, origin(service.address().port))
  const route = url.pathname
  if (!media?.legacy) res.setHeader('X-Media-Policy', 'revision-v1')
  res.setHeader('Access-Control-Expose-Headers', 'X-Media-Policy')
  if (media && route.startsWith('/api/works/media/')) return media.resolve(route, reply)
  const visible = works.slice(0, 3).filter(({ status }) => status === 'published')
  if (route === '/api/works') return reply({ items: visible, total: visible.length,
    page: Number(url.searchParams.get('page') ?? 1), limit: Number(url.searchParams.get('limit') ?? 20) })
  if (route === '/api/member/favorites') return reply({ items: visible })
  if (route === '/api/works/test-429') return reply({}, 429)
  if (route === '/api/works/test-503') return reply({}, 503)
  if (route === '/api/works/test-envelope') return reply({ items: [work] })
  if (route === '/api/works/test-malformed') { res.end('{'); return }
  if (route.startsWith('/api/works/')) {
    const id = route.split('/').pop()
    const target = works.find(w => (w.id === id || w.slug === id) && w.status === 'published')
    return reply(target ?? {}, target ? 200 : 404)
  }
  if (route === '/api/campaigns/active') return reply({})
  api.app(req, res)
})

function sandbox() {
  // 只複製展示所需的原始碼，不載入原專案環境檔、登入中介層或真實上傳服務。
  for (const item of ['package.json', 'tsconfig.json', 'postcss.config.mjs', 'messages', 'components', 'lib',
    'app/globals.css', 'app/layout.tsx', 'app/page.tsx', 'app/works', 'app/contact', 'app/inquiry', 'app/about',
    'app/admin/layout.tsx', 'app/admin/page.tsx', 'app/admin/login', 'app/admin/inquiries', 'app/member/layout.tsx', 'app/member/favorites',
    'app/member/page.tsx', 'app/member/inquiries',
    ...(process.argv.includes('release-member') ? ['app/member/register', 'app/member/forgot-password',
      'app/member/verify', 'app/member/reset-password', 'app/member/useMailCredential.ts'] : []),
    ...(controlledMedia ? ['public/robots.txt', 'next.config.ts', 'app/media', 'app/api/admin/media', 'lib/server/media'] :
      ['main','angle-side','detail-1','detail-2'].map(name => 'public' + image(name)))]) {
    fs.cpSync(path.join(frontend, item), path.join(dir, item), {
      recursive: true, filter: file => !path.basename(file).startsWith('.') && path.basename(file) !== 'server',
    })
  }
  const approved = Object.fromEntries(works.filter(({ id }) => id !== 'test-empty').map(({ id, coverImage, images, videoUrl }) =>
    [id, { images: [coverImage, ...images.map(({ url }) => url)], video: videoUrl }]))
  if (!controlledMedia) fs.writeFileSync(path.join(dir, 'lib/approvedWorkMedia.ts'),
    'const samples: Record<string, {images: string[]; video?: string}> = ' + JSON.stringify(approved) +
    '\nexport function isPublishedMedia(id: string, url: string, kind: string) { return kind === "image" ? samples[id]?.images.includes(url) : samples[id]?.video === url }')
  fs.symlinkSync(path.join(frontend, 'node_modules'), path.join(dir, 'node_modules'), 'junction')
  const layout = path.join(dir, 'app/layout.tsx')
  fs.writeFileSync(layout, fs.readFileSync(layout, 'utf8').replace(/import .* from "next\/font\/google";/, '')
    .replace(/const notoSansTC =[\s\S]*?export const metadata/, 'const notoSansTC = {variable:""}, notoSerifTC = notoSansTC;\nexport const metadata'))
  if (!controlledMedia) fs.writeFileSync(path.join(dir, 'next.config.mjs'), 'export default { devIndicators: false }')
}

async function run() {
  const suites = ['inquiry', 'admin', 'gallery', 'regression', 'brand-member', 'work-detail', 'favorites', 'admin-login', 'inquiry-detached', 'work-visibility', 'media-approval']
  const selected = process.argv.slice(2)
  const checkPrice = selected.length === 1 && selected[0] === 'release-price'
  const isolatedBackend = checkPrice || (selected.length === 1 && ['admin-login-pg', 'release-fix-pg'].includes(selected[0]))
  const backend = process.env.YY_PG_BROWSER_ORIGIN
  if (isolatedBackend && !/^http:\/\/127\.0\.0\.1:\d+$/.test(backend ?? '')) {
    throw Error('此驗收僅接受隔離後端')
  }
  sandbox()
  if (checkRsc) media = await (await import('./media-http.mjs')).setupMedia(dir)
  if (checkLive) media = await (await import('./media-live.mjs')).setupLiveMedia(dir, work)
  service.listen(0, host)
  await once(service, 'listening')
  const env = { ...media?.env, TEMP: dir, TMP: dir, TMPDIR: dir, NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'development',
    NEXT_PUBLIC_API_URL: isolatedBackend ? backend : origin(service.address().port) }
  for (const k of ['SystemRoot','PATH','COMSPEC','PATHEXT','WINDIR','ProgramFiles','ProgramFiles(x86)']) {
    if (process.env[k]) env[k] = process.env[k]
  }
  const child = fork(path.join(here, 'next-local.mjs'), [], { cwd: dir, env, windowsHide: true })
  let browser
  try {
    const [port] = await Promise.race([once(child, 'message'), once(child, 'exit').then(() => { throw Error('Next 已停止') })])
    site = origin(port)
    if (checkPrice) {
      const { default: verify } = await import('./release-price.mjs')
      await verify(site)
      return
    }
    if (checkRsc) {
      const { default: verify } = await import('./media-rsc.mjs')
      await verify(site)
      await media.check(site)
      return
    }
    browser = await chromium.launch({ channel: 'msedge', headless: true, env, args: [
      '--disable-background-networking', '--disable-sync', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ] })
    const errors = []
    async function makePage(width, height, touch = false) {
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, isMobile: touch, locale: 'zh-TW', serviceWorkers: 'block' })
      page.setDefaultTimeout(15000)
      page.setDefaultNavigationTimeout(60000)
      page.on('pageerror', e => errors.push(e.message.slice(0, 180)))
      await page.route('**/*', route => [site, env.NEXT_PUBLIC_API_URL].includes(new URL(route.request().url()).origin)
        ? route.continue() : route.abort())
      return page
    }
    async function shot(page, name) {
      await page.waitForTimeout(480)
      await page.screenshot({ path: path.join(out, name + '.png') })
    }
    const context = { site, api, works, out, makePage, shot }
    if (checkLive) await media.check(context)
    else for (const suite of selected.length ? selected : suites) {
      if (!suites.includes(suite) && !isolatedBackend && !['release-retry', 'release-member'].includes(suite)) throw Error('未知測試')
      const check = await import('./' + suite + '.mjs')
      await check.default(context)
      console.log('通過', suite)
    }
    if (errors.length) throw Error(errors.join('\n'))
  } finally {
    await browser?.close()
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit')
      child.kill()
      await stopped
    }
    service.closeAllConnections()
    service.close()
    // 只清除本次建立且路徑核對無誤的副本。先解開連結，絕不穿越 node_modules。
    const resolved = fs.realpathSync(dir)
    if (resolved !== dir || path.dirname(resolved) !== fs.realpathSync(out)) throw Error('拒絕清理非本次測試路徑')
    fs.unlinkSync(path.join(resolved, 'node_modules'))
    fs.rmSync(resolved, { recursive: true, maxRetries: 3 })
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
