'use client'

import { useRef, useState } from 'react'
import { useGSAP } from '@gsap/react'
import { gsap, ScrollTrigger } from '@/lib/gsap'
import Link from 'next/link'
import type { WorkSnapshot } from '@/lib/api'
import { categoryLabel } from '@/lib/categories'
import { standInImage } from '@/lib/standInImages'

gsap.registerPlugin(ScrollTrigger)

interface Props {
  works: WorkSnapshot[]
}

function WorkCard({ work, i }: { work: WorkSnapshot; i: number }) {
  const [hovered, setHovered] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)
  const displayImage = work.coverImage || standInImage(work.categoryId)

  useGSAP(() => {
    if (!cardRef.current) return
    gsap.fromTo(
      cardRef.current,
      { y: 50, opacity: 0 },
      {
        y: 0,
        opacity: 1,
        duration: 1,
        delay: (i % 2) * 0.15,
        ease: 'power2.out',
        scrollTrigger: {
          trigger: cardRef.current,
          start: 'top 85%',
          toggleActions: 'play none none none',
        },
      }
    )
  }, { scope: cardRef })

  return (
    <div ref={cardRef}>
      <Link href={`/works/${work.categoryId}/${work.id}`} style={{ display: 'block', textDecoration: 'none' }}>
        <div
          className="works-card-thumb"
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
        >
          {displayImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={displayImage}
              alt={work.titleZh}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                display: 'block',
                transform: hovered ? 'scale(1.04)' : 'scale(1)',
                transition: 'transform 0.6s ease',
              }}
            />
          ) : (
            <div
              style={{
                width: '100%',
                height: '100%',
                background: 'linear-gradient(135deg, #111010 0%, #1A1815 50%, #111010 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <span
                style={{
                  fontFamily: 'var(--font-noto-serif-tc)',
                  fontSize: '6rem',
                  color: '#C49A5A',
                  opacity: 0.12,
                  lineHeight: 1,
                }}
              >
                {work.titleZh[0]}
              </span>
            </div>
          )}
          <div className="works-card-overlay">
            <span style={{ color: '#C49A5A', fontSize: '0.75rem', letterSpacing: '0.2em' }}>
              查看詳情
            </span>
          </div>
        </div>

        <div>
          <p
            style={{
              fontSize: '0.6875rem',
              letterSpacing: '0.2em',
              color: 'rgba(196,154,90,0.75)',
              marginBottom: '0.5rem',
            }}
          >
            {categoryLabel(work.categoryId)}
          </p>
          <h2
            style={{
              fontFamily: 'var(--font-noto-serif-tc)',
              fontSize: 'clamp(1.2rem, 2.5vw, 1.8rem)',
              fontWeight: 300,
              color: '#E8ECF0',
              letterSpacing: '0.06em',
              lineHeight: 1.3,
              marginBottom: '0.4rem',
            }}
          >
            {work.titleZh}
          </h2>
          {work.materials.length > 0 && (
            <p style={{ fontSize: '0.95rem', color: '#A8A39D', letterSpacing: '0.08em' }}>
              {work.materials.join(' · ')}
            </p>
          )}
          {work.priceType === 'fixed' && work.price != null && (
            <p style={{ fontSize: '0.9rem', color: '#C49A5A', letterSpacing: '0.05em', marginTop: '0.5rem' }}>
              NT$ {Number(work.price).toLocaleString()}
            </p>
          )}
          {work.priceType === 'range' && work.priceMin != null && work.priceMax != null && (
            <p style={{ fontSize: '0.9rem', color: '#C49A5A', letterSpacing: '0.05em', marginTop: '0.5rem' }}>
              NT$ {Number(work.priceMin).toLocaleString()} – {Number(work.priceMax).toLocaleString()}
            </p>
          )}
          {work.priceType === 'inquiry' && (
            <p style={{ fontSize: '0.875rem', color: '#A8A39D', letterSpacing: '0.08em', marginTop: '0.5rem' }}>
              洽詢價格
            </p>
          )}
        </div>
      </Link>
    </div>
  )
}

export default function WorksGallery({ works }: Props) {
  if (works.length === 0) {
    return (
      <div style={{ padding: '4rem 0 8rem', maxWidth: '44ch', borderTop: '1px solid rgba(196,154,90,0.12)' }}>
        <p style={{
          fontFamily: 'var(--font-noto-serif-tc)', fontSize: '1.25rem', color: '#F0EBE0',
          letterSpacing: '0.08em', marginTop: '2rem', marginBottom: '0.75rem',
        }}>
          精選作品即將呈現
        </p>
        <p style={{ fontSize: '0.9375rem', color: '#B8B3AD', lineHeight: 1.8, marginBottom: '2rem' }}>
          每一件手工金工作品都在細細打磨中。歡迎先與我們談談您心中的那一件。
        </p>
        <Link href="/inquiry" className="nav-link-hero" style={{
          fontSize: '0.9rem', letterSpacing: '0.2em', color: '#C49A5A', textTransform: 'uppercase',
        }}>
          開始對話 →
        </Link>
      </div>
    )
  }

  return (
    <div
      className="works-grid"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(2, 1fr)',
        gap: '4rem 3rem',
        padding: 0,
      }}
    >
      {works.map((work, i) => (
        <WorkCard key={work.id} work={work} i={i} />
      ))}
    </div>
  )
}
