import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inquiryFixture } from './inquiry-fixture.mjs'

const body = { name: '測試客戶', email: 'test@example.invalid', message: '本機測試' }

test('相同客戶可另送，變更 products 不得沿用同一識別', async () => {
  const api = inquiryFixture()
  const headers = { 'idempotency-key': crypto.randomUUID() }
  const data = { ...body, products: [{ id: 'test', name: '測試作品' }] }
  assert.equal((await api.request('POST /', { headers, body: data })).status, 201)
  assert.equal((await api.request('POST /', { headers, body })).status, 409)
  assert.equal((await api.request('POST /', { headers: { 'idempotency-key': crypto.randomUUID() }, body: data })).status, 201)
  assert.equal(api.rows.length, 2)
  assert.equal(api.events.length, 4)
})

for (const studio of [false, true]) for (const customer of [false, true]) {
  test(`分封追蹤及並行輪詢，工作室拒收=${studio}，客戶拒收=${customer}`, async () => {
    const api = inquiryFixture()
    await api.request('POST /', { body })
    if (studio) api.faults.studio = 'reject'
    if (customer) api.faults.customer = 'reject'
    for (let i = 0; i < 4; i++) await Promise.all([api.poll(), api.poll()])
    assert.deepEqual(api.events.map(e => e.status), [studio, customer].map(fail => fail ? 'failed' : 'processed'))
    assert.deepEqual(api.events.map(e => e.retryCount), [studio, customer].map(fail => fail ? 3 : 0))
    assert.equal(api.inbox.length, Number(!studio) + Number(!customer))
    assert.equal(new Set(api.inbox.map(m => m.to)).size, api.inbox.length)
  })
}

test('只重試明確被拒的客戶信', async () => {
  const api = inquiryFixture()
  await api.request('POST /', { body })
  api.faults.customer = 'reject'
  await api.poll()
  api.faults.customer = null
  await api.poll()
  assert.deepEqual(api.inbox.map(mail => mail.to), ['test-inbox@example.invalid', body.email])
  assert.deepEqual(api.events.map(e => e.status), ['processed', 'processed'])
})

for (const reason of ['timeout', 'missing', 'network']) {
  test('已呼叫寄件但回應不明，停止自動重寄 ' + reason, async () => {
    const api = inquiryFixture()
    await api.request('POST /', { body })
    api.faults.studio = reason
    await api.poll()
    await api.poll()
    assert.deepEqual(api.events.map(e => e.status), ['unknown', 'processed'])
    assert.equal(api.events[0].errorMessage, 'UNCONFIRMED')
    assert.equal(api.inbox.length, 2)
    assert.deepEqual(api.log, [])
  })
}

test('接單後回寫中斷，逾時改為未確認，不重寄或寫入識別', async () => {
  const api = inquiryFixture()
  await api.request('POST /', { body })
  api.faults.ack = true
  await api.poll()
  for (const event of api.events) event.lastRetryAt = new Date(0)
  api.faults.ack = false
  await api.poll()
  assert.deepEqual(api.events.map(e => e.status), ['unknown', 'unknown'])
  assert.equal(api.inbox.length, 2)
  assert.ok(api.log.every(args => args.length === 1 && args[0] === 'ACK_UNCONFIRMED'))
})

for (const side of [0, 1]) {
  for (const state of ['processed', 'unknown', 'failed', 'inquiry_sending', 'inquiry_queued', 'legacy']) {
    test(`重複分封只隔離有歧義的目的，目的=${side}，狀態=${state}`, async () => {
      const api = inquiryFixture()
      await api.request('POST /', { body })
      const original = api.events[side]
      const duplicate = { ...original, eventId: crypto.randomUUID(), status: state, lastRetryAt: new Date() }
      if (state === 'legacy') duplicate.eventType = 'INQUIRY_SUBMITTED'
      api.events.push(duplicate)
      const before = structuredClone(api.events)
      const detail = await api.request('GET /:id', { params: { id: api.rows[0].id } })
      assert.equal(detail.body.notifications[side === 0 ? 'studio' : 'customer'], 'duplicate')
      assert.deepEqual(api.events, before)
      assert.equal(api.inbox.length, 0)
      await Promise.all([api.poll(), api.poll()])
      await api.poll()
      assert.equal(api.events.length, 3)
      assert.equal(original.status, 'unknown')
      assert.equal(original.errorMessage, state === 'legacy' ? 'LEGACY_MIXED' : 'DUPLICATE_EVENT')
      assert.equal(duplicate.status, state === 'inquiry_queued' ? 'unknown' : state)
      assert.equal(api.inbox.length, state === 'legacy' ? 0 : 1)
    })
  }
}

test('認領後讀單期間新增同目的事件，兩個待核對、另一封仍可寄', async () => {
  const api = inquiryFixture()
  await api.request('POST /', { body })
  api.faults.beforeReadInquiry = () => {
    delete api.faults.beforeReadInquiry
    const [claimed] = api.events.filter(event => event.status === 'inquiry_sending')
    api.events.push({ ...claimed, eventId: crypto.randomUUID(), status: 'inquiry_queued', lastRetryAt: null })
  }
  await api.poll()
  await api.poll()
  assert.equal(api.events.filter(event => event.errorMessage === 'DUPLICATE_EVENT').length, 2)
  assert.equal(api.inbox.length, 1)
})

test('讀單期間停止，已領交班，另一封保留在佇列', async () => {
  const api = inquiryFixture()
  await api.request('POST /', { body })
  let stopping = false
  api.faults.beforeReadInquiry = () => { stopping = true }
  await api.poll(() => stopping)
  assert.equal(api.inbox.length, 0)
  assert.equal(api.events.filter(event => event.errorMessage === 'STOP_BEFORE_SEND').length, 1)
  assert.equal(api.events.filter(event => event.status === 'inquiry_queued').length, 1)
})

test('空認領時間直接待核對，不補寄', async () => {
  const api = inquiryFixture()
  await api.request('POST /', { body })
  Object.assign(api.events[0], { status: 'inquiry_sending', lastRetryAt: null })
  await api.poll()
  await api.poll()
  assert.equal(api.events[0].errorMessage, 'INVALID_CLAIM')
  assert.equal(api.events[0].retryCount, 0)
  assert.equal(api.inbox.length, 1)
})

test('認領後讀單期間持有時間被替換，舊工作不投遞或覆寫', async () => {
  const api = inquiryFixture()
  await api.request('POST /', { body })
  api.faults.beforeReadInquiry = () => {
    delete api.faults.beforeReadInquiry
    api.events[0].lastRetryAt = new Date(+api.events[0].lastRetryAt + 1000)
  }
  await api.poll()
  assert.equal(api.events[0].status, 'inquiry_sending')
  assert.equal(api.events[0].retryCount, 0)
  assert.deepEqual(api.inbox.map(mail => mail.to), [body.email])
  assert.deepEqual(api.log, [['CLAIM_LOST']])
})
