'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useMailCredential } from '../useMailCredential'

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000'

export default function VerifyPage() {
  const token = useMailCredential()
  const [state, setState] = useState<'ready' | 'sending' | 'verified' | 'invalid' | 'unknown'>('ready')

  async function verify() {
    if (!token || state !== 'ready') return
    setState('sending')
    try {
      const response = await fetch(API_URL + '/api/member/verify', {
        method: 'POST', referrerPolicy: 'no-referrer', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
      })
      if (response.status === 400) setState('invalid')
      else setState(response.ok && (await response.json()).verified === true ? 'verified' : 'unknown')
    } catch {
      setState('unknown')
    }
  }

  if (token === undefined) return null
  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '2rem', textAlign: 'center' }}>
      <div>
        <h1>驗證電子郵件</h1>
        <p role="status" style={{ margin: '1.5rem 0' }}>
          {!token || state === 'invalid' ? '驗證連結無效或已失效。'
            : state === 'verified' ? '信箱已驗證，您可以登入了。'
            : state === 'unknown' ? '暫時無法確認驗證結果，請先嘗試登入。'
            : state === 'sending' ? '驗證中…' : '請確認這是您為永裕工藝註冊的信箱。'}
        </p>
        {token && (state === 'ready' || state === 'sending')
          ? <button className="btn-cta-outline" disabled={state === 'sending'} onClick={verify}>確認驗證</button>
          : <Link href="/member/login">前往登入</Link>}
      </div>
    </main>
  )
}
