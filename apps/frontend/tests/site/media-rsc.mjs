import assert from 'node:assert/strict'

// 不執行瀏覽器 JS，直接核對原始 HTML、Flight 及路由預取。上游故意提供未核准網址。
export default async function verify(site) {
  for (const route of ['/', '/works', '/works/ring/test-empty']) {
    for (const headers of [{}, { RSC: '1' }, { RSC: '1', 'Next-Router-Prefetch': '1' }]) {
      const res = await fetch(site + route, { headers, redirect: 'error' })
      assert.equal(res.status, 200)
      const type = res.headers.get('content-type')
      assert.match(type, headers.RSC ? /text\/x-component/ : /text\/html/)
      const text = await res.text()
      if (!headers['Next-Router-Prefetch']) assert.match(text, /測試用缺圖作品/)
      const leak = /\/images\/works\/|lumiere-hero\.mp4|test-only-unavailable\.mp4|og:image|twitter:image/.exec(text)
      assert.equal(leak?.[0], undefined, route + ' ' + type + ' ' + leak?.[0])
      console.log('PASS', route, type, headers['Next-Router-Prefetch'] ? '預取' : '完整')
    }
  }
  for (const route of ['/images/works/lumiere-ring/main.png', '/videos/lumiere-hero.mp4',
    '/_next/image?url=%2Fmedia%2F00000000-0000-4000-8000-000000000001.webp&w=640&q=75']) {
    const res = await fetch(site + route, { redirect: 'manual' })
    assert.ok([400, 404].includes(res.status), route + ' ' + res.status)
    console.log('PASS', route, res.status)
  }
}
