import assert from 'node:assert/strict'
import { test } from 'node:test'
import { writeFile } from 'node:fs/promises'
import { denied, hash, modes, withProbe } from './media-probe.mjs'

const fixture = Buffer.alloc(192 * 1024, 0x53)
fixture.write('SYNTHETIC TRANSPORT TEST ONLY')

test('MR-09 版本守門查核後尚未開檔、傳輸中與撤回後的新請求各有獨立決策', async () => {
  await withProbe(fixture, async ({ read, state, replica, first: source, revoke, sha256 }) => {
    state.policy = replica(source)
    const download = await read('GET')
    assert.equal(download.status, 200)
    const reader = download.body.getReader()
    const first = await reader.read()
    assert.ok(first.value.length > 0 && first.value.length < fixture.length)

    // 精確停在查核成功返回後、開檔之前，不用睡眠推測先後。
    const checked = Promise.withResolvers()
    const resume = Promise.withResolvers()
    state.afterDecision = () => { checked.resolve(); return resume.promise }
    const inFlight = read('Range')
    await Promise.race([checked.promise, inFlight.then(() => { throw Error('未到達撤回控制點') })])
    revoke()
    state.afterDecision = undefined
    try {
      for (const versioned of [true, false]) for (const mode of modes) await denied(await read(mode, versioned))
    } finally {
      resume.resolve()
    }
    const allowed = await inFlight
    assert.equal(allowed.status, 206)
    assert.deepEqual(Buffer.from(await allowed.arrayBuffer()), fixture.subarray(0, 1024))
    const parts = [first.value]
    for (let part = await reader.read(); !part.done; part = await reader.read()) parts.push(part.value)
    assert.equal(hash(Buffer.concat(parts)), sha256)
    assert.deepEqual([state.checks, state.queries], [8, 8])
  })
})

test('MR-09 舊演算法對照，查詢等待期間切換清冊，舊決策仍受即時作品狀態約束', async () => {
  await withProbe(fixture, async ({ read, state, row, previous, withdrawn }) => {
    for (const archive of [false, true]) {
      const started = Promise.withResolvers()
      const resume = Promise.withResolvers()
      state.policy = previous
      state.beforeLoad = () => { started.resolve(); return resume.promise }
      const pending = read('Range')
      await Promise.race([started.promise, pending.then(() => { throw Error('未進入資料載入器') })])
      state.beforeLoad = undefined
      state.policy = withdrawn
      if (archive) row.status = 'archived'
      try {
        await denied(await read('Range'))
      } finally {
        resume.resolve()
      }
      const response = await pending
      if (archive) await denied(response)
      else {
        assert.equal(response.status, 206)
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), fixture.subarray(0, 1024))
      }
    }
    assert.deepEqual([state.checks, state.queries], [4, 2])
  })
})

test('MR-09 負對照，僅靠舊清冊仍能交付，先下架或解除所有附掛可阻斷混版', async () => {
  await withProbe(fixture, async ({ read, state, row, invalid, withdrawn, previous }) => {
    for (const policy of [invalid, withdrawn]) {
      state.policy = policy
      await denied(await read('Range'))
    }
    state.policy = previous
    const stale = await read('Range')
    assert.equal(stale.status, 206, '舊副本行為改變，須重新評估撤回契約')
    assert.deepEqual(Buffer.from(await stale.arrayBuffer()), fixture.subarray(0, 1024))
    assert.deepEqual([state.checks, state.queries], [3, 1])
    // 模擬既有共用作品資料先下架，再解除附掛。即使回到已發布也不能再取得原檔。
    for (const patch of [{ status: 'archived' }, { status: 'published', videoUrl: null }]) {
      Object.assign(row, patch)
      for (const policy of [previous, invalid, withdrawn]) {
        state.policy = policy
        for (const mode of modes) await denied(await read(mode))
      }
    }
    assert.deepEqual([state.checks, state.queries], [21, 7])
  })
})

test('MR-05／09 版本守門拒絕失聯、查詢中撤回、混版、重啟、回退與未接線後端', async () => {
  await withProbe(fixture, async ({ read, state, first, second, replica, revoke, previous }) => {
    const old = replica(first)
    const updated = replica(second)
    const refuseAll = async () => {
      for (const versioned of [true, false]) for (const mode of modes) await denied(await read(mode, versioned))
    }
    state.policy = old
    assert.equal((await read('HEAD')).status, 200)
    state.offline = true
    await refuseAll()
    state.policy = replica(first)
    await refuseAll()
    state.offline = false
    const started = Promise.withResolvers()
    const release = Promise.withResolvers()
    state.beforeLoad = () => { started.resolve(); return release.promise }
    const pending = read('Range')
    await Promise.race([started.promise, pending.then(() => { throw Error('未進入資料載入器') })])
    state.beforeLoad = undefined
    revoke()
    release.resolve()
    await denied(await pending)
    for (const policy of [updated, old, replica(second), replica(first), replica({ ...first, revision: 2 })]) {
      state.policy = policy
      await refuseAll()
    }
    state.policy = previous
    state.legacy = true
    await refuseAll()
  })
})

test('查核失敗與檔尾替換均不洩漏原始內容', async () => {
  await withProbe(fixture, async ({ state, read, target }) => {
    for (const fault of ['query', 'invalid', '429', '503', 'disconnect']) {
      state.fault = fault
      for (const mode of modes) await denied(await read(mode), fault === 'disconnect' ? 503 : 404)
    }
    assert.equal(state.queries, 3)
    state.fault = ''
    const tampered = Buffer.from(fixture)
    tampered[tampered.length - 1] ^= 1
    await writeFile(target, tampered)
    for (const mode of modes) await denied(await read(mode))
    assert.deepEqual([state.checks, state.queries], [18, 6])
  })
})

test('讀取中占滿 16 槽，第 17 次在查核前拒絕，取消後可再使用', async () => {
  await withProbe(fixture, async ({ read, state }) => {
    const held = await Promise.all(Array.from({ length: 16 }, () => read('GET')))
    try {
      assert.ok(held.every(r => r.status === 200))
      const overflow = await read('HEAD')
      await denied(overflow, 429)
      assert.equal(overflow.headers.get('retry-after'), '60')
      assert.deepEqual([state.checks, state.queries], [16, 16])
    } finally {
      await Promise.all(held.map(r => r.body?.cancel()))
    }
    assert.equal((await read('HEAD')).status, 200)
    assert.deepEqual([state.checks, state.queries], [17, 17])
  })
})
