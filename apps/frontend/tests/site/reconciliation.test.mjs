import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inquiryFixture } from './inquiry-fixture.mjs'

test('跨 250 筆批次對帳，含單封缺漏、完全缺漏、舊版、重複與結果不明，不寄信', async () => {
  const api = inquiryFixture()
  const add = (aggregateId, eventType, status) => api.events.push({
    aggregateType: 'inquiry', aggregateId, eventType, status, retryCount: 0,
    createdAt: new Date(), payload: { private: '測試敏感資料' },
  })
  for (let n = 0; n < 260; n++) {
    const id = 'test-' + String(n).padStart(3, '0')
    api.rows.push({ id, createdAt: new Date(0), status: 'newInquiry' })
    if (n === 0) continue
    if (n === 1 || n === 2) {
      add(id, 'INQUIRY_SUBMITTED', n === 1 ? 'failed' : 'processed')
      continue
    }
    add(id, 'INQUIRY_STUDIO', n === 3 ? 'unknown' : 'processed')
    if (n > 4) add(id, 'INQUIRY_CONFIRMATION', 'processed')
    if (n === 259) add(id, 'INQUIRY_CONFIRMATION', 'processed')
  }
  const before = structuredClone(api.events)
  const review = page => api.request('GET /', { query: { review: '1', limit: 3, page } })
  const first = await review(1)
  const second = await review(2)
  assert.equal(first.body.total, 5)
  assert.equal(second.body.total, 5)
  const records = [...first.body.items, ...second.body.items]
  assert.deepEqual(records.map(r => r.id), ['test-259', 'test-004', 'test-003', 'test-001', 'test-000'])
  assert.deepEqual(records.map(r => r.notifications.customer), ['duplicate', 'missing', 'missing', 'legacyReview', 'missing'])
  assert.equal(records[2].notifications.studio, 'unknown')
  assert.equal((await api.request('GET /:id', { params: { id: 'test-002' } })).body.notifications.studio, 'legacy')
  assert.doesNotMatch(JSON.stringify(records), /測試敏感資料/)
  assert.deepEqual(api.events, before)
  assert.equal(api.inbox.length, 0)
})
