import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadCatalogue } from '../lib/catalogue'
import type { WorkSnapshot } from '../lib/api'

const works = Array.from({ length: 101 }, (_, i) => ({
  id: String(i).padStart(3, '0'), categoryId: i === 100 ? 'necklace' : 'ring',
  createdAt: '2026-12-17T00:00:00Z',
}) as WorkSnapshot)

const fetchPage: NonNullable<Parameters<typeof loadCatalogue>[0]> = async ({ page = 1, limit = 100 } = {}) => ({
  page, limit, items: works.slice((page - 1) * limit, page * limit), total: works.length,
})

test('相同排序時間下仍取回完整型錄及末頁獨有分類', async () => {
  assert.deepEqual(await loadCatalogue(fetchPage), works)
  assert.deepEqual(await loadCatalogue(fetchPage).then(rows => [...new Set(rows.map(row => row.categoryId))]), ['ring', 'necklace'])
})

test('中途失敗或重複資料都無法被當成完整型錄', async () => {
  await assert.rejects(loadCatalogue(query => query?.page === 2 ? Promise.reject(Error('503')) : fetchPage(query)))
  await assert.rejects(loadCatalogue(async query => {
    const result = await fetchPage(query)
    return query?.page === 2 ? { ...result, items: [works[0]] } : result
  }), /Invalid catalogue/)
})
