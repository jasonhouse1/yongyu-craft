import 'global-jsdom/register'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { render, fireEvent } from '@testing-library/react'
import WorkThumbnail from '../components/works/WorkThumbnail'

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
