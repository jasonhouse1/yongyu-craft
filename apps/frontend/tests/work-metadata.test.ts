import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWorkMetadata } from '../lib/workMetadata'
import type { WorkSnapshot } from '../lib/api'

// 只給 buildWorkMetadata 會讀到的欄位，其餘以型別轉換補足（純函式、不連 API/DB）。
function work(overrides: Partial<WorkSnapshot> = {}): WorkSnapshot {
  return {
    id: 'w-1',
    slug: 'liuguang-ring',
    titleZh: '流光戒指',
    subtitleZh: '晨露',
    descriptionZh: '手工鍛造的 18K 金戒。',
    categoryId: 'rings',
    materials: ['18K 黃金'],
    coverImage: '',
    images: [],
    ...overrides,
  } as WorkSnapshot
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const og = (m: ReturnType<typeof buildWorkMetadata>) => m.openGraph as any
const tw = (m: ReturnType<typeof buildWorkMetadata>) => m.twitter as any

test('找不到作品 → 只有「找不到作品」標題，不輸出分享圖', () => {
  const m = buildWorkMetadata(null)
  assert.equal(m.title, '找不到作品')
  assert.equal(m.openGraph, undefined)
})

test('canonical 用查到的 work.categoryId/work.id、安全編碼，與站內連結契約一致', () => {
  const m = buildWorkMetadata(work({ categoryId: 'rings', id: 'a b/c' }))
  assert.equal(m.alternates?.canonical, '/works/rings/a%20b%2Fc')
  // openGraph.url 與 canonical 相同、相對路徑（不含外來 Host）。
  assert.equal(og(m).url, '/works/rings/a%20b%2Fc')
  assert.equal(/^https?:\/\//.test(String(og(m).url)), false)
})

test('canonical 不受請求端 category 影響：以作品自身的 categoryId 為準', () => {
  // 以錯誤 category 進站也不影響——buildWorkMetadata 根本不吃 params。
  const m = buildWorkMetadata(work({ categoryId: 'necklaces', id: 'w-9' }))
  assert.equal(m.alternates?.canonical, '/works/necklaces/w-9')
})

// 真實性鐵則：沒有 PO 核准攝影的 provenance 機制前，任何 coverImage 都不得輸出成分享圖。
for (const [label, coverImage] of [
  ['空封面', ''],
  ['/media 上傳路徑（上傳≠已核准攝影）', '/media/real-photo.webp'],
  ['已知 AI 示意圖相對路徑', '/images/works/liuguang-ring.png'],
  ['示意圖的絕對 URL 形式（WEB-GPT 指出的繞過）', 'https://cdn.example.com/images/works/liuguang-ring.png'],
  ['未知來源的絕對 URL', 'https://example.com/unknown.jpg'],
] as const) {
  test(`封面=${label} → 一律不輸出商品分享圖、Twitter 退回 summary`, () => {
    const m = buildWorkMetadata(work({ coverImage }))
    assert.equal(og(m).images, undefined, 'openGraph 不得含商品圖')
    assert.equal(tw(m).card, 'summary')
    assert.equal(tw(m).images, undefined, 'Twitter 不得含商品圖')
    // 其餘 SEO 欄位仍保留。
    assert.ok(m.title)
    assert.ok(m.description)
    assert.ok(m.alternates?.canonical)
  })
}

test('標題：有副標題時以破折號串接，無副標題時只用主標', () => {
  assert.equal(buildWorkMetadata(work({ subtitleZh: '晨露' })).title, '流光戒指—晨露')
  assert.equal(buildWorkMetadata(work({ subtitleZh: undefined })).title, '流光戒指')
})

test('描述：無 descriptionZh 時以分類＋材質組出品牌描述', () => {
  const m = buildWorkMetadata(work({ descriptionZh: '', materials: ['鉑金', '鑽石'] }))
  assert.match(String(m.description), /鉑金、鑽石/)
  assert.match(String(m.description), /永裕工藝手作珠寶/)
})

test('描述：過長時截斷至 150 字加省略號', () => {
  const long = '金'.repeat(200)
  const m = buildWorkMetadata(work({ descriptionZh: long }))
  assert.equal(String(m.description).length, 151) // 150 + 省略號
  assert.ok(String(m.description).endsWith('…'))
})
