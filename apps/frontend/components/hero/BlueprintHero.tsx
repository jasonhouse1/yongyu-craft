'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'

/**
 * 首頁開場：設計藍圖（董事長 12/24 選定）。
 * 開場本體是 public/opening/ 的即時立體原型，以同源 iframe 嵌入（?site=1 會隱藏原型自己的品牌列與時間軸）。
 * 首頁是品牌策展：收尾戒指緩慢自轉、訪客可拖曳轉動，但不提供材質、視角、光源與縮放（12/24 董事長裁定）。
 * 先顯示靜態戒指；開場回報 yy-ready 才換成動畫，回報 yy-fail、八秒未就緒、減少動態或不支援立體繪圖時都留在靜態戒指。
 */
function canDraw3d() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return !!gl
  } catch {
    return false
  }
}

export default function BlueprintHero() {
  const [memberPath, setMemberPath] = useState('/member/login')
  const [live, setLive] = useState(false)
  const film = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (localStorage.getItem('yyc_member_token')) setMemberPath('/member')
  }, [])

  useEffect(() => {
    const host = film.current
    if (!host) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !canDraw3d()) return

    const f = document.createElement('iframe')
    f.title = '永裕工藝開場，約十二秒，可暫停或略過'
    f.src = '/opening/index.html?site=1&autoplay=1&act1=8'
    f.setAttribute('inert', '')
    const late = window.setTimeout(() => setLive(false), 8000)
    const show = (on: boolean) => {
      window.clearTimeout(late)
      setLive(on)
      if (on) f.removeAttribute('inert')
      else f.setAttribute('inert', '')
    }
    const ready = () => show(true)
    const fail = () => show(false)
    // 畫面太矮時開場的底排會落在首屏外，通知開場把略過移到上方。
    const low = matchMedia('(max-width:760px) and (max-height:480px)')
    const place = () => f.contentDocument?.documentElement.classList.toggle('low', low.matches)
    low.addEventListener('change', place)
    f.addEventListener('load', place)
    f.addEventListener('yy-ready', ready)
    f.addEventListener('yy-fail', fail)
    host.append(f)
    return () => {
      window.clearTimeout(late)
      low.removeEventListener('change', place)
      f.remove()
    }
  }, [])

  return (
    <section className={`blueprint-hero${live ? ' on' : ''}`} aria-label="永裕工藝，開場動畫">
      <h1 className="sr-only">永裕工藝，台灣手工金工珠寶</h1>
      <div ref={film} className="blueprint-film">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/hero/ring-turn.webp" alt="六爪單鑽戒，鑽石的彩色反光落在暗室牆上" />
      </div>
      <div className="blueprint-brand">YY</div>
      {/* 靜態戒指時（減少動態、不支援立體繪圖或載入失敗）也留一個探索作品入口；動畫播完由開場自己顯示。 */}
      <Link href="/works" className="blueprint-explore">
        探索作品<span aria-hidden="true">→</span>
      </Link>
      <nav className="blueprint-nav" aria-label="主要導覽">
        {[
          { href: '/works', label: '作品' },
          { href: '/about', label: '關於' },
          { href: '/contact', label: '聯絡' },
          { href: memberPath, label: '會員' },
        ].map((it) => (
          <Link key={it.label} href={it.href} className="nav-link-hero">
            {it.label}
          </Link>
        ))}
      </nav>
    </section>
  )
}
