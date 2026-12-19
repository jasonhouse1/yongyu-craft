import assert from 'node:assert/strict'

// 真正由 WorkRouter 產出的資料，未公開的固定價及上下限各有獨立的高辨識度數值。
export default async function verify(site) {
  for (const route of ['/', '/works', '/works/ring/price-test', '/works/ring/price-control']) {
    for (const headers of [{}, { RSC: '1' }, { RSC: '1', 'Next-Router-Prefetch': '1' }]) {
      const response = await fetch(site + route, { headers, redirect: 'error' })
      assert.equal(response.status, 200)
      const type = response.headers.get('content-type')
      assert.match(type, headers.RSC ? /text\/x-component/ : /text\/html/)
      const source = await response.text()
      const clean = source.replaceAll(',', '')
      assert.ok(!/98374162|87415263|99816273/.test(clean), '未授權金額出現在 ' + route)
      if (!headers['Next-Router-Prefetch']) {
        assert.ok(source.includes('測試合成戒指'), '未呈現受測資料 ' + route)
        if (route.endsWith('/price-control')) assert.ok(clean.includes('46571932'), '正對照未呈現有效固定價')
        if (route.endsWith('/price-test') && !headers.RSC) {
          assert.ok(source.includes('og:title') && source.includes('twitter:card'), '缺少分享資料')
          assert.ok(source.includes('洽詢價格'), '詢價制應顯示洽詢')
        }
      }
      console.log('PRC-07', route, headers['Next-Router-Prefetch'] ? '預取' : type)
    }
  }
}
