import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inquiryFixture } from './inquiry-fixture.mjs'

const body = { name: '測試客戶', email: 'test@example.invalid', message: '測試 <尺寸> & 工法' }

test('測試收件器收到工作室與客人兩封信，後台查到同一筆且可更新狀態', async () => {
  const api = inquiryFixture()
  const result = await api.request('POST /', { body })
  assert.equal(result.status, 201)
  const id = result.body.inquiryId
  const list = await api.request('GET /', { query: { status: 'newInquiry' } })
  assert.equal(list.body.items[0].id, id)
  assert.equal(list.body.items[0].message, undefined)
  assert.equal((await api.request('GET /:id', { params: { id } })).body.message, body.message)
  await api.poll()
  assert.equal(api.events[0].status, 'processed')
  assert.deepEqual(api.inbox.map(m => m.to), ['test-inbox@example.invalid', body.email])
  assert.ok(api.inbox.every(m => m.html.includes(id)))
  assert.match(api.inbox[0].html, /&lt;尺寸&gt; &amp;/)
  assert.doesNotMatch(api.inbox[1].html, /48 小時/)
  const update = await api.request('PUT /:id/status', { params: { id }, body: { status: 'contacted', adminNote: '測試聯絡', updatedAt: api.rows[0].updatedAt.toISOString() } })
  assert.equal(update.body.status, 'contacted')
  assert.equal(api.rows[0].repliedAt, undefined)
  assert.equal(api.rows[0].adminNote, '測試聯絡')
  assert.equal((await api.request('GET /', { query: { status: 'newInquiry' } })).body.total, 0)
})

for (const fault of ['mail', 'configured']) {
  test('郵件拒收或設定不全時重試三次並保留詢價 ' + fault, async () => {
    const api = inquiryFixture()
    api.faults[fault] = fault === 'mail'
    assert.equal((await api.request('POST /', { body })).status, 201)
    for (let i = 0; i < 4; i++) await api.poll()
    assert.equal(api.inbox.length, 0)
    assert.equal(api.events[0].status, 'failed')
    assert.equal(api.events[0].retryCount, 3)
    assert.equal((await api.request('GET /')).body.total, 1)
  })
}

test('寫到第一封事件即故障會一併回滾，使用原識別可再送', async () => {
  const api = inquiryFixture()
  const headers = { 'idempotency-key': crypto.randomUUID() }
  api.faults.enqueue = true
  const result = await api.request('POST /', { body, headers })
  assert.equal(result.status, 503)
  assert.equal(api.rows.length, 0)
  assert.equal(api.events.length, 0)
  assert.deepEqual(api.log, [['[Inquiry] write unconfirmed']])
  api.faults.enqueue = false
  assert.equal((await api.request('POST /', { body, headers })).status, 201)
  assert.equal(api.rows.length, 1)
  assert.equal(api.events.length, 2)
  assert.ok(api.events.every(e => JSON.stringify(e.payload) === '{"version":2}'))
})

test('必填缺漏、後端信箱格式錯誤不建單', async () => {
  const api = inquiryFixture()
  for (const patch of [{ email: 'test@invalid' }, { name: '' }, { message: '' }, { name: '  ' }, { message: '  ' }]) {
    assert.equal((await api.request('POST /', { body: { ...body, ...patch } })).status, 400)
  }
  assert.equal(api.rows.length, 0)
})

test('相同送出識別並行建單與逾時重試只通知一次，修改內容不冒充原收件', async () => {
  const work = { id: 'test-ring', status: 'published' }
  const api = inquiryFixture([work])
  const headers = { 'idempotency-key': crypto.randomUUID() }
  const submit = (patch = {}) => api.request('POST /', { headers, body: { ...body, workId: work.id, ...patch } })
  const results = await Promise.all([submit(), submit(), submit()])
  assert.equal(results[0].status, 201)
  assert.deepEqual(results[0], results[1])
  assert.deepEqual(results[1], results[2])
  await api.request('PUT /:id/status', { params: { id: api.rows[0].id }, body: { status: 'contacted', adminNote: '測試備註', updatedAt: api.rows[0].updatedAt.toISOString() } })
  work.status = 'archived'
  assert.deepEqual(await submit(), results[0])
  assert.equal((await submit({ message: '另一個需求' })).status, 409)
  assert.equal(api.rows.length, 1)
  assert.equal(api.rows[0].status, 'contacted')
  assert.equal(api.events.length, 2)
  assert.equal(api.rows[0].adminNote, '測試備註')
  await api.poll()
  assert.equal(api.inbox.length, 2)
})

test('新送出拒絕無效、草稿或下架作品，舊客戶端仍可獨立送出', async () => {
  const api = inquiryFixture([{ id: 'draft', status: 'draft' }, { id: 'old', status: 'archived' }])
  for (const workId of ['draft', 'old', 'missing']) {
    assert.equal((await api.request('POST /', { body: { ...body, workId } })).status, 404)
  }
  assert.equal((await api.request('POST /', { body, headers: { 'idempotency-key': 'invalid' } })).status, 400)
  assert.equal(api.rows.length, 0)
  await api.request('POST /', { body })
  await api.request('POST /', { body })
  assert.equal(api.rows.length, 2)
})

test('來客品項只出現在管理詳情，舊空值相容並保留順序', async () => {
  const api = inquiryFixture()
  const products = [{ id: 'b', name: '合成品項乙' }, { id: 'a', name: '合成品項甲' }]
  const headers = { 'idempotency-key': crypto.randomUUID() }
  const result = await api.request('POST /', { body: { ...body, products }, headers })
  assert.equal(result.status, 201)
  const id = result.body.inquiryId
  assert.deepEqual((await api.request('GET /:id', { params: { id } })).body.products, products)
  assert.equal((await api.request('GET /')).body.items[0].products, undefined)
  assert.equal((await api.request('POST /', { body: { ...body, products: [...products].reverse() }, headers })).status, 409)
  for (const products of [[], undefined]) {
    const legacy = await api.request('POST /', { body: { ...body, products } })
    assert.deepEqual((await api.request('GET /:id', { params: { id: legacy.body.inquiryId } })).body.products, [])
  }
})

test('配送欄位只接受布林，省略與 false 正規化後可重播', async () => {
  const api = inquiryFixture()
  for (const needsShipping of [true, false, undefined]) {
    const headers = { 'idempotency-key': crypto.randomUUID() }
    const submit = value => api.request('POST /', { body: { ...body, needsShipping: value }, headers })
    const first = await submit(needsShipping)
    assert.equal(first.status, 201)
    assert.equal(api.rows[0].needsShipping, needsShipping ?? false)
    const repeat = await submit(needsShipping ?? false)
    assert.equal(repeat.status, 201)
    assert.equal(repeat.body.inquiryId, first.body.inquiryId)
  }
  for (const needsShipping of ['false', 'true', {}, 1, null]) {
    assert.equal((await api.request('POST /', { body: { ...body, needsShipping } })).status, 400)
  }
  assert.equal(api.rows.length, 3)
})
