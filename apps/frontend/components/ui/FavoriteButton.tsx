'use client'

import { useState } from 'react'
import { useMember } from '@/lib/member-context'
import { useRouter } from 'next/navigation'

import { changeFavorite, favoriteError, useFavorites } from '@/lib/member-favorites'

interface Props {
  workId: string
  categoryId: string
}

export default function FavoriteButton({ workId, categoryId }: Props) {
  const { token, isLoggedIn } = useMember()
  const router = useRouter()
  const { state, reload } = useFavorites(token)
  const favorited = state.kind === 'ready' && state.items.some(work => work.id === workId)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<{ token: string; message: string }>()
  const disabled = loading || (isLoggedIn && state.kind !== 'ready')

  async function toggle() {
    if (!token || state.kind === 'expired') {
      router.push('/member/login?redirect=' + encodeURIComponent('/works/' + categoryId + '/' + workId))
      return
    }
    if (disabled) return
    setLoading(true)
    setError(undefined)
    const message = await changeFavorite(token, workId, favorited ? 'DELETE' : 'POST')
    if (message) setError({ token, message })
    reload()
    setLoading(false)
  }

  return (
    <>
    <button
      onClick={toggle}
      disabled={disabled && state.kind !== 'expired'}
      aria-label={isLoggedIn && state.kind === 'expired' ? '重新登入' : favorited ? '取消收藏' : '加入收藏'}
      style={{
        background: 'none',
        border: 'none',
        cursor: loading ? 'not-allowed' : 'pointer',
        fontSize: '1.4rem',
        color: favorited ? 'var(--color-gold)' : 'var(--color-text-secondary)',
        transition: 'color 0.2s ease',
        padding: '4px 8px',
        minHeight: 44,
        minWidth: 44,
        lineHeight: 1,
        opacity: loading ? 0.5 : 1,
      }}
      onMouseEnter={e => { if (!loading) (e.currentTarget as HTMLButtonElement).style.color = '#C49A5A' }}
      onMouseLeave={e => { if (!loading && !favorited) (e.currentTarget as HTMLButtonElement).style.color = 'var(--color-text-secondary)' }}
    >
      {isLoggedIn && state.kind !== 'ready' ? '—' : favorited ? '♥' : '♡'}
    </button>
    {isLoggedIn && state.kind === 'error' && <button onClick={reload}>重試載入收藏</button>}
    {isLoggedIn && state.kind === 'expired' && <span role="status">{favoriteError(401)}</span>}
    {error && error.token === token && <span role="alert">{error.message}</span>}
    </>
  )
}
