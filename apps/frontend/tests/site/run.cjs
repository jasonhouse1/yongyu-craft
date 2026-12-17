// 在 apps/frontend 執行 node tests/site/run.cjs。只使用本機 Next、Edge 與合成資料。
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { fork } = require('node:child_process')
const { once } = require('node:events')
const { chromium } = require('@playwright/test')
const { inquiryFixture } = require('./inquiry-fixture.cjs')

const frontend = path.resolve(__dirname, '../..')
const out = path.resolve(frontend, '../../.hub/round-2-checks')
fs.mkdirSync(out, { recursive: true })
const dir = fs.mkdtempSync(path.join(out, 'next-'))
const host = '127.0.0.1'
const origin = port => 'http://' + host + ':' + port
const image = name => '/images/works/lumiere-ring/' + name + '.png'
const work = {
  id: 'test-ring', titleZh: '測試用戒指', categoryId: 'ring', slug: 'test-ring',
  status: 'published', materials: ['材質測試'], techniques: ['工法測試'], priceType: 'inquiry',
  currency: 'TWD', isAvailable: true, isCustomizable: false, coverImage: image('main'),
  images: ['angle-side', 'detail-1'].map((name, i) => ({
    id: String(i), sortOrder: i, url: image(name), altZh: '測試視角 ' + (i + 2),
  })),
  descriptionZh: '僅供本機測試，圖片未經實拍授權確認，非販售作品。',
}
const works = [work, { ...work, id: 'test-custom', titleZh: '測試用客製戒指', isAvailable: false, isCustomizable: true },
  { ...work, id: 'test-empty', titleZh: '測試用缺圖作品', coverImage: '', images: [] },
  { ...work, id: 'test-broken', titleZh: '測試用損壞圖片', coverImage: '/missing.png', images: [] }]
const api = inquiryFixture(works)
let site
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
  if (route === '/api/works' || route === '/api/member/favorites') return reply({ items: works.slice(0, 3), total: 3 })
  if (route.startsWith('/api/works/')) {
    const target = works.find(w => w.id === route.split('/').pop() && w.status === 'published')
    return reply(target ?? {}, target ? 200 : 404)
  }
  if (route === '/api/campaigns/active') return reply({})
  const action = route === '/api/inquiries' ? 'POST /' : route === '/api/admin/inquiries' ? 'GET /' :
    /^\/api\/admin\/inquiries\/[^/]+\/status$/.test(route) ? 'PUT /:id/status' : null
  if (!action || !action.startsWith(req.method + ' ')) return reply({}, 404)
  let content = ''
  for await (const chunk of req) content += chunk
  const result = await api.request(action, {
    body: content && JSON.parse(content), headers: req.headers, query: Object.fromEntries(url.searchParams),
    params: { id: route.split('/')[4] },
  })
  if (req.method === 'POST' && api.delay) await new Promise(resolve => setTimeout(resolve, api.delay))
  reply(result.body, result.status)
})

function sandbox() {
  // 只複製展示所需的原始碼，不載入原專案環境檔、登入中介層或真實上傳服務。
  for (const item of ['package.json', 'tsconfig.json', 'postcss.config.mjs', 'messages', 'components', 'lib',
    'app/globals.css', 'app/layout.tsx', 'app/page.tsx', 'app/works', 'app/contact', 'app/inquiry',
    'app/admin/layout.tsx', 'app/admin/inquiries', 'app/member/layout.tsx', 'app/member/favorites',
    ...['main','angle-side','detail-1','detail-2'].map(name => 'public' + image(name))]) {
    fs.cpSync(path.join(frontend, item), path.join(dir, item), {
      recursive: true, filter: file => !path.basename(file).startsWith('.') && path.basename(file) !== 'server',
    })
  }
  fs.symlinkSync(path.join(frontend, 'node_modules'), path.join(dir, 'node_modules'), 'junction')
  const layout = path.join(dir, 'app/layout.tsx')
  fs.writeFileSync(layout, fs.readFileSync(layout, 'utf8').replace(/import .* from "next\/font\/google";/, '')
    .replace(/const notoSansTC =[\s\S]*?export const metadata/, 'const notoSansTC = {variable:""}, notoSerifTC = notoSansTC;\nexport const metadata'))
  fs.writeFileSync(path.join(dir, 'next.config.mjs'), 'export default { devIndicators: false }')
}

async function run() {
  sandbox()
  service.listen(0, host)
  await once(service, 'listening')
  const env = { TEMP: dir, TMP: dir, TMPDIR: dir, NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'development',
    NEXT_PUBLIC_API_URL: origin(service.address().port) }
  for (const k of ['SystemRoot','PATH','COMSPEC','PATHEXT','WINDIR','ProgramFiles','ProgramFiles(x86)']) {
    if (process.env[k]) env[k] = process.env[k]
  }
  const child = fork(path.join(__dirname, 'next-local.cjs'), [], { cwd: dir, env, windowsHide: true })
  let browser
  try {
    const [port] = await Promise.race([once(child, 'message'), once(child, 'exit').then(() => { throw Error('Next 已停止') })])
    site = origin(port)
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
    for (const suite of process.argv.slice(2).length ? process.argv.slice(2) : ['inquiry']) {
      if (!['inquiry', 'gallery', 'regression'].includes(suite)) throw Error('未知測試')
      await require('./' + suite + '.cjs')(context)
      console.log('通過', suite)
    }
    if (errors.length) throw Error(errors.join('\n'))
  } finally {
    await browser?.close()
    child.kill()
    service.closeAllConnections()
    service.close()
    // 只解開本次建立的連結，絕不遞迴穿越 node_modules。
    fs.unlinkSync(path.join(dir, 'node_modules'))
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
