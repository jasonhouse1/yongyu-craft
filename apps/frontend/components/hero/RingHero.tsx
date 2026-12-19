'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import messages from '@/messages/zh.json'
import './ring-hero.css'

function Sparkle({ cx, cy, s, delay, rot = 0 }: { cx: number; cy: number; s: number; delay: number; rot?: number }) {
  return (
    <g className="ring-sparkle" style={{ animationDelay: `${delay}s` }}>
      <g transform={`translate(${cx} ${cy}) rotate(${rot}) scale(${s})`}>
        {/* long 4-point star */}
        <path d="M0 -60 L5 -6 L60 0 L5 6 L0 60 L-5 6 L-60 0 L-5 -6 Z" fill="#FFFFFF" opacity="0.95" />
        {/* short diagonal */}
        <path d="M0 -26 L3 -3 L26 0 L3 3 L0 26 L-3 3 L-26 0 L-3 -3 Z" fill="#EAF2FF" opacity="0.8" transform="rotate(45)" />
        <circle r="3.5" fill="#FFFFFF" />
      </g>
    </g>
  )
}

function Diamond() {
  return (
    <g>
      {/* prongs / setting on the band */}
      <path d="M452 300 L446 324 M548 300 L554 324 M500 292 L500 322" stroke="#C49A5A" strokeWidth="4" strokeLinecap="round" />
      <ellipse cx="500" cy="322" rx="34" ry="9" fill="#8C6E42" opacity="0.7" />
      {/* brilliant-cut diamond */}
      <polygon points="470,268 530,268 560,296 500,350 440,296" fill="url(#diaGrad)" stroke="#F4F9FF" strokeWidth="1.3" />
      <line x1="440" y1="296" x2="560" y2="296" stroke="#F4F9FF" strokeWidth="1" opacity="0.75" />
      <line x1="470" y1="268" x2="530" y2="268" stroke="#FFFFFF" strokeWidth="1" />
      <line x1="470" y1="268" x2="452" y2="296" stroke="#FFFFFF" strokeWidth="0.8" opacity="0.6" />
      <line x1="530" y1="268" x2="548" y2="296" stroke="#FFFFFF" strokeWidth="0.8" opacity="0.6" />
      <line x1="470" y1="268" x2="500" y2="296" stroke="#FFFFFF" strokeWidth="0.6" opacity="0.4" />
      <line x1="530" y1="268" x2="500" y2="296" stroke="#FFFFFF" strokeWidth="0.6" opacity="0.4" />
      <line x1="440" y1="296" x2="500" y2="350" stroke="#FFFFFF" strokeWidth="0.8" opacity="0.5" />
      <line x1="560" y1="296" x2="500" y2="350" stroke="#FFFFFF" strokeWidth="0.8" opacity="0.5" />
      <line x1="500" y1="296" x2="500" y2="350" stroke="#FFFFFF" strokeWidth="0.6" opacity="0.4" />
      <line x1="470" y1="296" x2="500" y2="350" stroke="#FFFFFF" strokeWidth="0.5" opacity="0.3" />
      <line x1="530" y1="296" x2="500" y2="350" stroke="#FFFFFF" strokeWidth="0.5" opacity="0.3" />
    </g>
  )
}

/** The gold band (open centre). */
function Band() {
  return (
    <g>
      <circle cx="500" cy="500" r="200" fill="none" stroke="#241b10" strokeWidth="2" />
      <circle cx="500" cy="500" r="170" fill="none" stroke="#241b10" strokeWidth="2" />
      <circle cx="500" cy="500" r="185" fill="none" stroke="url(#bandGold)" strokeWidth="30" />
      <circle cx="500" cy="500" r="197" fill="none" stroke="rgba(251,235,200,0.4)" strokeWidth="1.2" />
      <circle cx="500" cy="500" r="173" fill="none" stroke="rgba(94,69,38,0.8)" strokeWidth="1.2" />
    </g>
  )
}

const defs = (
  <defs>
    <linearGradient id="bandGold" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#F2DCAC" />
      <stop offset="0.5" stopColor="#C49A5A" />
      <stop offset="1" stopColor="#5E4526" />
    </linearGradient>
    <linearGradient id="diaGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#F2F8FF" />
      <stop offset="0.5" stopColor="#C4D4EC" />
      <stop offset="1" stopColor="#93A9C8" />
    </linearGradient>
  </defs>
)

export default function RingHero() {
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(true)
  const [paused, setPaused] = useState(false)
  const [sequence, setSequence] = useState(0)

  useEffect(() => setReady(true), [])

  function finish() {
    setPlaying(false)
    setPaused(false)
  }

  function replay() {
    setSequence(previous => previous + 1)
    setPlaying(true)
  }

  return (
    <section className="ring-hero site-width" aria-labelledby="home-brand">
      <div className="ring-hero-copy">
        <h1 id="home-brand">{messages.nav.brand}</h1>
        <p>珠寶與戒指</p>
        <Link className="ring-hero-cta" href="/works">{messages.hero.cta}<span aria-hidden="true">↗</span></Link>
      </div>
      <div className="ring-hero-art">
        <div className="ring-stage" aria-hidden="true">
          <svg
            key={sequence}
            className="ring-drawing"
            data-playing={ready && playing}
            data-paused={paused}
            viewBox="275 245 450 480"
            onAnimationEnd={event => { if (event.target === event.currentTarget) finish() }}
          >
            {defs}
            <Band />
            <g className="ring-diamond"><Diamond /></g>
            <Sparkle cx={500} cy={300} s={0.85} delay={4.4} />
            <Sparkle cx={500} cy={300} s={0.65} delay={5.15} rot={24} />
          </svg>
        </div>
        {ready && (
          <div className="ring-controls">
            <button type="button" onClick={() => playing ? finish() : replay()}>
              {playing ? '略過開場' : '重播開場'}
            </button>
            <button type="button" disabled={!playing} onClick={() => setPaused(value => !value)}>
              {paused ? '繼續動畫' : '暫停動畫'}
            </button>
          </div>
        )}
      </div>
    </section>
  )
}
