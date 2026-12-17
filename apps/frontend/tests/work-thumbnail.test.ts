import 'global-jsdom/register'
import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { render, fireEvent } from '@testing-library/react'
import WorkThumbnail from '../components/works/WorkThumbnail'
import { approvedWorkMedia } from '../lib/approvedWorkMedia'

// IR-10 後縮圖只顯示逐件登錄的網址。測試期間暫時登錄合成作品，結束後還原為正式清單。
const registry = approvedWorkMedia as Record<string, { images: readonly string[] } | undefined>
beforeEach(() => {
  registry.one = { images: ['/broken.webp', '/backup.webp', '/failed-before-mount.webp', '/liuguang-ring.png'] }
  registry.two = { images: ['/broken.webp'] }
})
afterEach(() => {
  delete registry.one
  delete registry.two
})

test('未登錄的網址不顯示，直接呈現缺圖說明', () => {
  const { container, unmount } = render(createElement(WorkThumbnail, { work: {
    id: 'unregistered', titleZh: '測試戒指', coverImage: '/broken.webp', images: [],
  } }))
  assert.equal(container.querySelector('img'), null)
  assert.match(container.textContent ?? '', /尚無作品照片/)
  unmount()
})

test('縮圖忽略概念圖，失敗後依序換圖並在更換作品時重置', () => {
  const work = {
    id: 'one', titleZh: '測試戒指', coverImage: '/broken.webp',
    images: [
      { id: 'concept', url: '/liuguang-ring.png', sortOrder: 0 },
      { id: 'backup', url: '/backup.webp', sortOrder: 1 },
    ],
  }
  const { container, rerender, unmount } = render(createElement(WorkThumbnail, { work }))
  const src = () => container.querySelector('img')?.getAttribute('src')
  assert.equal(src(), '/broken.webp')
  fireEvent.error(container.querySelector('img')!)
  assert.equal(src(), '/backup.webp')
  fireEvent.error(container.querySelector('img')!)
  assert.match(container.textContent ?? '', /尚無作品照片/)
  rerender(createElement(WorkThumbnail, { work: { ...work, id: 'two', images: [] } }))
  assert.equal(src(), '/broken.webp')
  fireEvent.error(container.querySelector('img')!)
  assert.equal(src(), undefined)
  unmount()
})

test('接管時已經失敗的封面會自動從次圖接續', () => {
  const complete = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'complete')!
  Object.defineProperty(HTMLImageElement.prototype, 'complete', {
    configurable: true, get() { return this.getAttribute('src') === '/failed-before-mount.webp' },
  })
  try {
    const { container, unmount } = render(createElement(WorkThumbnail, { work: {
      id: 'one', titleZh: '測試戒指', coverImage: '/failed-before-mount.webp',
      images: [{ id: 'backup', url: '/backup.webp', sortOrder: 0 }],
    } }))
    assert.equal(container.querySelector('img')?.getAttribute('src'), '/backup.webp')
    unmount()
  } finally {
    Object.defineProperty(HTMLImageElement.prototype, 'complete', complete)
  }
})
