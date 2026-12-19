const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
export const mediaFilename = new RegExp('^' + uuid + '\\.(webp|mp4)$')
const uploaded = new RegExp('^/media/' + uuid + '\\.webp$')
const published = new RegExp('^/media/' + uuid + '\\.(webp|mp4)\\?v=[a-f0-9]{64}$')

export function previewPath(url: string) {
  return uploaded.test(url) ? '/api/admin' + url : undefined
}

// 只接受新版公開 DTO 產生的版本網址。交付當下仍須由伺服器查核。
export function publishedPath(url: string, kind: 'image' | 'video') {
  return published.test(url) && url.includes(kind === 'image' ? '.webp?' : '.mp4?')
}
