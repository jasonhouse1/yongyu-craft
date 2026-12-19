'use client'

import { useEffect, useState } from 'react'

// 新信件只用網址片段。舊重設信仍可讀取，並立即從目前的歷史紀錄移除。
export function useMailCredential(legacyReset = false) {
  const [value, setValue] = useState<string>()
  useEffect(() => {
    const url = new URL(window.location.href)
    const token = new URLSearchParams(url.hash.slice(1)).get('token')
      ?? (legacyReset ? url.searchParams.get('token') : null)
    if (url.hash || url.search) window.history.replaceState(window.history.state, '', url.pathname)
    // 開發模式重跑 effect 時，網址已清空。
    setValue(previous => previous ?? (token && /^[a-f0-9]{64}$/.test(token) ? token : ''))
  }, [legacyReset])
  return value
}
