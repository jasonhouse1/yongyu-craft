'use client'

import { useRef } from 'react'
import { useGSAP } from '@gsap/react'
import { gsap, ScrollTrigger } from '@/lib/gsap'
import Link from 'next/link'
import type { WorkSnapshot } from '@/lib/api'
import { categoryLabel } from '@/lib/categories'
import { workOffer } from '@/lib/workOffer'
import WorkThumbnail from './WorkThumbnail'

gsap.registerPlugin(ScrollTrigger)

interface Props {
  works: WorkSnapshot[]
}

function WorkCard({ work, i }: { work: WorkSnapshot; i: number }) {
  const cardRef = useRef<HTMLDivElement>(null)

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
        <div className="works-card-thumb">
          <WorkThumbnail work={work} />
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
          <p style={{ fontSize: '0.9rem', color: 'var(--color-gold)', marginTop: '0.5rem' }}>
            {workOffer(work).summary}
          </p>
        </div>
      </Link>
    </div>
  )
}

export default function WorksGallery({ works }: Props) {
  return (
    <div
      className="works-grid"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        gap: '4rem 3rem',
        padding: '3rem 0',
      }}
    >
      {works.map((work, i) => (
        <WorkCard key={work.id} work={work} i={i} />
      ))}
    </div>
  )
}
