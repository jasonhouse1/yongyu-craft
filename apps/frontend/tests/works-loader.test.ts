import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  loadAllWorks,
  buildUndoPatch,
  loadResultToState,
  type WorkRow,
} from '../app/admin/works/_components/work-mapping'

// 產生一頁的 item（只有 id 影響完整性驗證，其餘欄位交給 mapApiWork 補預設）。
function items(startId: number, count: number): unknown[] {
  return Array.from({ length: count }, (_, i) => ({
    id: String(startId + i),
    slug: `w-${startId + i}`,
    titleZh: `作品 ${startId + i}`,
    categoryId: 'ring',
    materials: [],
    status: 'published',
    priceType: 'inquiry',
    coverImage: '',
    updatedAt: '2026-01-01',
  }))
}

// 由固定回應陣列組出 fetchPage；記錄被呼叫的頁數以驗證不過度抓取。
function pager(pages: unknown[], calls?: number[]) {
  return async (page: number) => {
    calls?.push(page)
    if (page - 1 >= pages.length) throw new Error('page out of range')
    return pages[page - 1]
  }
}

test('空目錄（total 0、單頁空）→ complete、0 筆', async () => {
  const r = await loadAllWorks(pager([{ items: [], total: 0 }]))
  assert.equal(r.status, 'complete')
  assert.equal(r.status === 'complete' && r.works.length, 0)
  assert.equal(r.status === 'complete' && r.total, 0)
})

test('單一未滿頁（total 5）→ complete、5 筆', async () => {
  const r = await loadAllWorks(pager([{ items: items(1, 5), total: 5 }]))
  assert.equal(r.status, 'complete')
  assert.equal(r.status === 'complete' && r.works.length, 5)
})

test('多頁精確（total 250：100/100/50）→ complete、250 筆', async () => {
  const calls: number[] = []
  const r = await loadAllWorks(
    pager(
      [
        { items: items(1, 100), total: 250 },
        { items: items(101, 100), total: 250 },
        { items: items(201, 50), total: 250 },
      ],
      calls,
    ),
  )
  assert.equal(r.status, 'complete')
  assert.equal(r.status === 'complete' && r.works.length, 250)
  assert.deepEqual(calls, [1, 2, 3])
})

test('整頁邊界（total 200：100/100）→ complete，且不多抓第 3 頁', async () => {
  const calls: number[] = []
  const r = await loadAllWorks(
    pager([{ items: items(1, 100), total: 200 }, { items: items(101, 100), total: 200 }], calls),
  )
  assert.equal(r.status, 'complete')
  assert.deepEqual(calls, [1, 2])
})

test('items 非陣列（畸形 200）→ failed', async () => {
  const r = await loadAllWorks(pager([{ items: { nope: true }, total: 3 }]))
  assert.equal(r.status, 'failed')
  assert.equal(r.status === 'failed' && r.reason, 'items-not-array')
})

test('回應非物件 → failed', async () => {
  const r = await loadAllWorks(pager(['not-json' as unknown]))
  assert.equal(r.status, 'failed')
})

test('fetchPage 擲錯（連線/非2xx）→ failed', async () => {
  const r = await loadAllWorks(async () => {
    throw new Error('HTTP 500')
  })
  assert.equal(r.status, 'failed')
  assert.equal(r.status === 'failed' && r.reason, 'fetch-error')
})

test('缺 total → incomplete（fail-closed，不當成已載入數）', async () => {
  const r = await loadAllWorks(pager([{ items: items(1, 5) }]))
  assert.equal(r.status, 'incomplete')
  assert.equal(r.status === 'incomplete' && r.reason, 'bad-total')
})

test('total 非整數 → incomplete', async () => {
  const r = await loadAllWorks(pager([{ items: items(1, 5), total: 5.5 }]))
  assert.equal(r.status, 'incomplete')
  assert.equal(r.status === 'incomplete' && r.reason, 'bad-total')
})

test('total 跨頁變動 → incomplete', async () => {
  const r = await loadAllWorks(
    pager([{ items: items(1, 100), total: 250 }, { items: items(101, 100), total: 300 }]),
  )
  assert.equal(r.status, 'incomplete')
  assert.equal(r.status === 'incomplete' && r.reason, 'total-changed')
})

test('跨頁重複 ID → incomplete', async () => {
  const r = await loadAllWorks(
    pager([{ items: items(1, 100), total: 150 }, { items: items(100, 50), total: 150 }]),
  )
  assert.equal(r.status, 'incomplete')
  assert.equal(r.status === 'incomplete' && r.reason, 'duplicate-id')
})

test('item 缺 id → incomplete invalid-id', async () => {
  const bad = [...items(1, 2), { slug: 'no-id' }]
  const r = await loadAllWorks(pager([{ items: bad, total: 3 }]))
  assert.equal(r.status, 'incomplete')
  assert.equal(r.status === 'incomplete' && r.reason, 'invalid-id')
})

test('items:[null]（畸形）→ incomplete bad-item，不崩潰', async () => {
  const r = await loadAllWorks(pager([{ items: [null], total: 1 }]))
  assert.equal(r.status, 'incomplete')
  assert.equal(r.status === 'incomplete' && r.reason, 'bad-item')
})

test('id 為物件 {} → incomplete invalid-id（不被 String 放行）', async () => {
  const r = await loadAllWorks(pager([{ items: [{ id: {} }], total: 1 }]))
  assert.equal(r.status, 'incomplete')
  assert.equal(r.status === 'incomplete' && r.reason, 'invalid-id')
})

test('id 為空白字串 → incomplete invalid-id', async () => {
  const r = await loadAllWorks(pager([{ items: [{ id: '   ' }], total: 1 }]))
  assert.equal(r.status, 'incomplete')
  assert.equal(r.status === 'incomplete' && r.reason, 'invalid-id')
})

test('單頁筆數超過 100 → incomplete oversized-page', async () => {
  const r = await loadAllWorks(pager([{ items: items(1, 101), total: 101 }]))
  assert.equal(r.status, 'incomplete')
  assert.equal(r.status === 'incomplete' && r.reason, 'oversized-page')
})

// ── 操作級純函式：undo payload 不含 priceType / 完整度→狀態 ──
const sampleBefore: WorkRow = {
  id: '1',
  slug: 'w-1',
  titleZh: '原標題',
  subtitleZh: '原副標',
  categoryId: 'ring',
  materials: ['18K 黃金'],
  status: 'draft',
  priceType: 'fixed',
  isAvailable: true,
  isFeatured: false,
  coverImage: '',
  updatedAt: '2026-01-01',
  currency: 'TWD',
}

test('buildUndoPatch 只還原實際改動欄位，且永不含 priceType（R3）', () => {
  const undo = buildUndoPatch(sampleBefore, ['titleZh', 'status', 'priceType'])
  assert.deepEqual(undo, { titleZh: '原標題', status: 'draft' })
  assert.equal('priceType' in undo, false)
})

test('buildUndoPatch 即使傳入 priceType 也剔除（undo 不改價格模式）', () => {
  const undo = buildUndoPatch(sampleBefore, ['priceType'])
  assert.deepEqual(undo, {})
})

test('loadResultToState：GET 失敗→error（鎖批次/匯出）、不完整→truncated、完整→ok', () => {
  assert.equal(loadResultToState({ status: 'failed', reason: 'fetch-error' }), 'error')
  assert.equal(loadResultToState({ status: 'incomplete', works: [], total: 9, reason: 'over-limit' }), 'truncated')
  assert.equal(loadResultToState({ status: 'complete', works: [], total: 0 }), 'ok')
})

test('缺口：未滿頁但筆數與 total 不符 → incomplete count-mismatch', async () => {
  const r = await loadAllWorks(pager([{ items: items(1, 5), total: 9 }]))
  assert.equal(r.status, 'incomplete')
  assert.equal(r.status === 'incomplete' && r.reason, 'count-mismatch')
})

test('超過載入上限（total 4000、頁頁滿）→ incomplete over-limit，且抓取不超過 30 頁', async () => {
  const calls: number[] = []
  const fetchPage = async (page: number) => {
    calls.push(page)
    return { items: items((page - 1) * 100 + 1, 100), total: 4000 }
  }
  const r = await loadAllWorks(fetchPage)
  assert.equal(r.status, 'incomplete')
  assert.equal(r.status === 'incomplete' && r.reason, 'over-limit')
  assert.equal(r.status === 'incomplete' && r.works.length, 3000)
  assert.equal(calls.length, 30)
  assert.equal(Math.max(...calls), 30)
})
