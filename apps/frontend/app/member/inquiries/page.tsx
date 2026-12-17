import Link from 'next/link'

export default function MemberInquiriesPage() {
  return (
    <main style={{ padding: '3rem' }}>
      <h1 style={{ fontFamily: 'var(--font-noto-serif-tc)', fontSize: 'clamp(1.5rem, 3vw, 2.5rem)', fontWeight: 300, color: '#E8ECF0', letterSpacing: '0.06em', marginBottom: '3rem' }}>
        詢價記錄
      </h1>
      <p>目前暫不提供線上查閱詢價紀錄。如需確認進度，請透過站內詢價與我們聯繫。</p>
      <Link href="/inquiry">前往站內詢價 →</Link>
    </main>
  )
}
