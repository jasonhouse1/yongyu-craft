'use client'

import { useState } from 'react'
import Link from 'next/link'
import { workImagesFor } from '@/lib/standInImages'
import WorkThumbnail from '@/components/works/WorkThumbnail'
import { categoryLabel } from '@/lib/categories'
import { useMember } from '@/lib/member-context'

import { changeFavorite, favoriteError, useFavorites } from '@/lib/member-favorites'

export default function MemberFavoritesPage() {
  const { token } = useMember()
  const { state, reload } = useFavorites(token)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<{ token: string; message: string }>()
  const works = state.kind === 'ready' ? state.items : []

  async function removeFavorite(workId: string) {
    if (!token || pending) return
    setPending(true)
    setError(undefined)
    const message = await changeFavorite(token, workId, 'DELETE')
    if (message) setError({ token, message })
    reload()
    setPending(false)
  }

  return (
    <main style={{ padding: 'clamp(1.5rem, 5vw, 3rem)', overflowWrap: 'anywhere' }}>
      <p style={{ fontSize: '0.65rem', letterSpacing: '0.4em', color: 'rgba(196,154,90,0.6)', marginBottom: '1rem' }}>
        FAVOURITES
      </p>
      <h1 style={{ fontFamily: 'var(--font-noto-serif-tc)', fontSize: 'clamp(1.5rem, 3vw, 2.5rem)', fontWeight: 300, color: '#E8ECF0', letterSpacing: '0.06em', marginBottom: '3rem' }}>
        收藏作品
      </h1>
      {state.kind === 'loading' && <p role="status">載入中…</p>}
      {state.kind === 'expired' && <p role="status">{favoriteError(401)}</p>}
      {state.kind === 'error' && <><p role="status">{favoriteError()}</p><button onClick={reload}>重試載入</button></>}
      {error && error.token === token && <p role="alert">{error.message}</p>}
      {state.kind === 'ready' && works.length === 0 && (
        <div style={{ textAlign: 'center', padding: '4rem 0' }}>
          <p style={{ color: '#A8A39D', fontSize: '0.875rem', marginBottom: '1.5rem' }}>尚未收藏任何作品</p>
          <Link href="/works" style={{ fontSize: '0.75rem', letterSpacing: '0.15em', color: 'rgba(196,154,90,0.6)' }}>
            瀏覽作品 →
          </Link>
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 220px), 1fr))', gap: '2rem' }}>
        {works.map(work => (
          <div key={work.id} style={{ position: 'relative' }}>
            <Link href={`/works/${work.categoryId}/${work.id}`} style={{ display: 'block', textDecoration: 'none' }}>
              <div style={{
                aspectRatio: '3/4', backgroundColor: 'rgba(196,154,90,0.06)',
                border: '1px solid rgba(196,154,90,0.1)', overflow: 'hidden', marginBottom: '1rem',
              }}>
                <WorkThumbnail title={work.titleZh} images={workImagesFor(work)} />
              </div>
              <p style={{ fontFamily: 'var(--font-noto-serif-tc)', fontSize: '1rem', color: '#E8ECF0', fontWeight: 300, marginBottom: '0.25rem' }}>
                {work.titleZh}
              </p>
              <p style={{ fontSize: '0.7rem', color: '#A8A39D', letterSpacing: '0.08em' }}>
                {categoryLabel(work.categoryId)}
              </p>
            </Link>
            <button
              disabled={pending}
              onClick={() => removeFavorite(work.id)}
              style={{
                position: 'absolute', top: '0.75rem', right: '0.75rem',
                background: 'rgba(8,7,6,0.7)', border: 'none', color: '#C49A5A',
                fontSize: '1.1rem', cursor: 'pointer', minWidth: 44, minHeight: 44, lineHeight: 1,
              }}
              title="取消收藏"
              aria-label={`取消收藏「${work.titleZh}」`}
            >
              ♥
            </button>
          </div>
        ))}
      </div>
    </main>
  )
}
