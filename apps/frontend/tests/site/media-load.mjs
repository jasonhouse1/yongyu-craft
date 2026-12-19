import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { denied, hash, modes, withProbe } from './media-probe.mjs'

// 量測一次請求從進入媒體服務至消費完畢。只用合成傳輸資料，影片解碼另由 media-live 驗收。
const MiB = 1024 * 1024
const round = n => Math.round(n * 10) / 10
const bytes = Buffer.alloc(20 * MiB, 0x53)
bytes.write('SYNTHETIC TRANSPORT TEST ONLY')
const part = hash(bytes.subarray(0, 1024))
const mixed = [...modes, ...modes]
assert.ok(global.gc, '請以 --expose-gc 在獨立的測試程序執行')

async function measure(label, batch, repeats, { read, state, sha256 }, expected) {
  const checks = state.checks
  const queries = state.queries
  const stats = new Map()
  const status = {}
  let rss = 0, peak = 0, buffers = 0
  for (let wave = 0; wave < repeats; wave++) {
    global.gc()
    const base = process.memoryUsage()
    const sample = () => {
      const current = process.memoryUsage()
      peak = Math.max(peak, current.rss)
      rss = Math.max(rss, current.rss - base.rss)
      buffers = Math.max(buffers, current.arrayBuffers - base.arrayBuffers)
    }
    const timer = setInterval(sample, 5)
    try {
      await Promise.all(batch.map(async mode => {
        const start = performance.now()
        const response = await read(mode)
        sample()
        status[response.status] = (status[response.status] ?? 0) + 1
        if (expected) await denied(response, expected)
        else {
          assert.equal(response.status, mode === 'Range' ? 206 : 200)
          assert.match(response.headers.get('cache-control'), /no-store/)
          const size = mode === 'Range' ? 1024 : bytes.length
          assert.equal(Number(response.headers.get('content-length')), size)
          if (mode === 'HEAD') assert.equal(response.body, null)
          else {
            const digest = createHash('sha256')
            let length = 0
            for await (const chunk of response.body) {
              digest.update(chunk)
              length += chunk.byteLength
            }
            assert.equal(length, size)
            assert.equal(digest.digest('hex'), mode === 'Range' ? part : sha256)
          }
        }
        sample()
        const times = stats.get(mode) ?? []
        times.push(performance.now() - start)
        stats.set(mode, times)
      }))
    } finally {
      clearInterval(timer)
    }
  }
  const latency = {}
  for (const [mode, ms] of stats) {
    ms.sort((a, b) => a - b)
    latency[mode] = [ms[0], ms[Math.ceil(ms.length / 2) - 1], ms.at(-1)].map(round)
  }
  const calls = state.checks - checks
  const loads = state.queries - queries
  assert.equal(calls, batch.length * repeats)
  assert.equal(loads, state.fault === '429' ? 0 : calls)
  console.log(JSON.stringify({ label, status, calls, loads, latency, peakMiB: round(peak / MiB),
    rssDeltaMiB: round(rss / MiB), buffersDeltaMiB: round(buffers / MiB) }))
}

await withProbe(bytes, async probe => {
  const { read, state, target } = probe
  assert.equal((await read('HEAD')).status, 200) // 暖機一次，不計入表格
  for (const mode of modes) await measure('單路 ' + mode, [mode], 3, probe)
  await measure('六路並行', mixed, 3, probe)
  state.fault = 'query'
  await measure('查詢失敗', mixed, 1, probe, 404)
  state.fault = '429'
  await measure('後端 429', mixed, 1, probe, 404)
  state.fault = ''
  const file = await open(target, 'r+')
  try { await file.write(Buffer.from([0]), 0, 1, bytes.length - 1) } finally { await file.close() }
  await measure('檔尾雜湊不符', mixed, 1, probe, 404)
})
// 大小檢查獨立於雜湊，故意給超限檔正確的授權版本。
await withProbe(Buffer.concat([bytes, Buffer.from([0])]), probe => measure('上限加一位元組', modes, 1, probe, 404))
