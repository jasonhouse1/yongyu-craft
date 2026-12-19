'use client'

import { useRef } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useMember } from '@/lib/member-context'
import messages from '@/messages/zh.json'
import './site-nav.css'

export default function InnerNav() {
  const pathname = usePathname()
  const { isLoggedIn } = useMember()
  const menu = useRef<HTMLDetailsElement>(null)
  const toggle = useRef<HTMLElement>(null)

  if (pathname === '/admin' || pathname.startsWith('/admin/')) return null

  const links = [
    { href: '/works', section: '/works', label: messages.nav.works },
    { href: '/about', section: '/about', label: '品牌' },
    { href: '/inquiry', section: '/inquiry', label: '詢價' },
    { href: isLoggedIn ? '/member' : '/member/login', section: '/member', label: '會員' },
  ]
  const renderLinks = () => links.map(({ href, section, label }) => (
    <Link key={section} href={href}
      aria-current={pathname === href ? 'page' : pathname.startsWith(section + '/') ? 'location' : undefined}
      onClick={() => { if (menu.current) menu.current.open = false }}>
      {label}
    </Link>
  ))

  return (
    <header className="site-header">
      <a className="site-skip" href="#site-content">跳至主要內容</a>
      <div className="site-nav site-width">
        <Link className="site-brand" href="/" aria-current={pathname === '/' ? 'page' : undefined}>
          <span aria-hidden="true">YY</span> {messages.nav.brand}
        </Link>
        <nav className="site-nav-desktop" aria-label="主要導覽">
          {renderLinks()}
        </nav>
        <details key={pathname} ref={menu} className="site-menu" suppressHydrationWarning onKeyDown={event => {
          if (event.key !== 'Escape' || !event.currentTarget.open) return
          event.preventDefault()
          event.currentTarget.open = false
          toggle.current?.focus()
        }}>
          <summary ref={toggle} className="site-menu-toggle">
            選單 <span aria-hidden="true" />
          </summary>
          <nav aria-label="主要導覽">{renderLinks()}</nav>
        </details>
      </div>
    </header>
  )
}
