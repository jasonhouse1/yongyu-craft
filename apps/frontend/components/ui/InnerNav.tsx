'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useMember } from '@/lib/member-context'
import messages from '@/messages/zh.json'
import './site-nav.css'

export default function InnerNav() {
  const pathname = usePathname()
  const { isLoggedIn } = useMember()
  const [enhanced, setEnhanced] = useState(false)
  const [openedAt, setOpenedAt] = useState<string | null>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const open = openedAt === pathname

  useEffect(() => setEnhanced(true), [])

  if (pathname === '/admin' || pathname.startsWith('/admin/')) return null

  const links = [
    { href: '/works', section: '/works', label: messages.nav.works },
    { href: '/about', section: '/about', label: '品牌' },
    { href: '/inquiry', section: '/inquiry', label: '詢價' },
    { href: isLoggedIn ? '/member' : '/member/login', section: '/member', label: '會員' },
  ]

  return (
    <header className="site-header" data-enhanced={enhanced} data-open={open}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !open || !toggle.current?.getClientRects().length) return
        event.preventDefault()
        setOpenedAt(null)
        toggle.current.focus()
      }}>
      <a className="site-skip" href="#site-content">跳至主要內容</a>
      <div className="site-nav site-width">
        <Link className="site-brand" href="/" aria-current={pathname === '/' ? 'page' : undefined}>
          <span aria-hidden="true">YY</span> {messages.nav.brand}
        </Link>
        <button ref={toggle} type="button" className="site-menu-toggle" aria-expanded={open}
          aria-controls="site-nav-links" onClick={() => setOpenedAt(open ? null : pathname)}>
          選單 <span aria-hidden="true">{open ? '−' : '+'}</span>
        </button>
        <nav id="site-nav-links" aria-label="主要導覽">
          {links.map(({ href, section, label }) => (
            <Link key={section} href={href}
              aria-current={pathname === href ? 'page' : pathname.startsWith(section + '/') ? 'location' : undefined}
              onClick={() => setOpenedAt(null)}>
              {label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  )
}
