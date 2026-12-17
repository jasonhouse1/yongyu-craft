'use client'

import { useState } from 'react'

interface Props {
  src: string
  alt: string
}

export default function WorkHeroImage({ src, alt }: Props) {
  const [failedSrc, setFailedSrc] = useState<string>()
  if (failedSrc === src) {
    return (
      <p style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: 'var(--color-text-secondary)' }}>
        作品照片暫時無法顯示
      </p>
    )
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      fetchPriority="high"
      onError={() => setFailedSrc(src)}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }}
    />
  )
}
