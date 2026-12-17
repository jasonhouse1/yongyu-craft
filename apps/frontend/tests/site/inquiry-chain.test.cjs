const { test } = require('node:test')
const assert = require('node:assert/strict')
const { inquiryFixture } = require('./inquiry-fixture.cjs')

const body = { name: '測試客戶', email: 'test@example.invalid', message: '測試 <尺寸> & 工法' }

test('測試收件器收到工作室與客人兩封信，後台查到同一筆且可更新狀態', async () => {
  const api = inquiryFixture()
  const result = await api.request('POST /', { body })
  assert.equal(result.status, 201)
  const id = result.body.inquiryId
  const list = await api.request('GET /', { query: { status: 'newInquiry' } })
  assert.equal(list.body.items[0].id, id)
  assert.equal(list.body.items[0].message, body.message)
  await api.poll()
  assert.equal(api.events[0].status, 'processed')
  assert.deepEqual(api.inbox.map(m => m.to), ['test-inbox@example.invalid', body.email])
  assert.ok(api.inbox.every(m => m.html.includes(id)))
  assert.match(api.inbox[0].html, /&lt;尺寸&gt; &amp;/)
  assert.doesNotMatch(api.inbox[1].html, /48 小時/)
  const update = await api.request('PUT /:id/status', { params: { id }, body: { status: 'contacted', adminNote: '測試聯絡' } })
  assert.equal(update.body.status, 'contacted')
  assert.ok(update.body.repliedAt)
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

test('通知排程失敗仍回覆建單成功、保留紀錄與對帳識別', async () => {
  const api = inquiryFixture()
  api.faults.enqueue = true
  const result = await api.request('POST /', { body })
  assert.equal(result.status, 201)
  assert.equal(api.rows[0].id, result.body.inquiryId)
  assert.equal(api.events.length, 0)
  assert.equal(api.log[0][1], result.body.inquiryId)
})

test('必填缺漏、後端信箱格式錯誤不建單', async () => {
  const api = inquiryFixture()
  for (const patch of [{ email: 'test@invalid' }, { name: '' }, { message: '' }]) {
    assert.equal((await api.request('POST /', { body: { ...body, ...patch } })).status, 400)
  }
  assert.equal(api.rows.length, 0)
})
