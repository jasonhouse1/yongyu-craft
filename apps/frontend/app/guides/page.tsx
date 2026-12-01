import type { Metadata } from 'next'
import Link from 'next/link'
import styles from './guides.module.css'

export const metadata: Metadata = {
  title: '戒圍與珠寶保養指南',
  description: '認識戒指內徑與內周長、試戴前的尺寸記錄，以及不同材質、寶石與鑲嵌狀況的保養注意事項。',
}

const sources = [
  { id: 'fit-source', label: 'GIA：Ring Size Guide', href: 'https://4cs.gia.edu/en-us/blog/how-to-determine-ring-size-tips-and-ring-size-chart/', topic: '量測誤差、溫度、指節與寬版戒指的試戴考量；本頁不採用跨制式對照數值。' },
  { id: 'size-source', label: 'Tiffany & Co.：Ring Size Guide', href: 'https://media.tiffany.com/is/content/Tiffany/Tiffany_Ring_Size_Guide', topic: '內徑、指節、款式差異及列印比例。' },
  { id: 'care-source', label: 'GIA：How to Clean Jewelry', href: 'https://4cs.gia.edu/en-us/blog/holiday-buying-guide-clean-jewelry/', topic: '金屬、清潔劑與鑲嵌狀況需分別考慮。' },
  { id: 'pearl-source', label: 'GIA：Pearl Care and Cleaning Guide', href: 'https://www.gia.edu/pearl-care-cleaning', topic: '珍珠的日常輕拭，以及超音波、蒸氣與化學品限制。' },
  { id: 'emerald-source', label: 'GIA：Emerald Care and Cleaning Guide', href: 'https://www.gia.edu/emerald-care-cleaning', topic: '裂隙與填充處理可能影響清潔方式。' },
  { id: 'opal-source', label: 'GIA：Opal Care and Cleaning Guide', href: 'https://www.gia.edu/opal-care-cleaning', topic: '高熱、溫度驟變及化學品風險。' },
]

export default function GuidesPage() {
  return (
    <main className={styles.page} data-guide-version="content-001">
      <a href="#ring-size" className={styles.skipLink}>跳至戒圍指南</a>
      <div className={styles.topline}>
        <Link href="/works" prefetch={false} className={styles.brand}>永裕工藝</Link>
        <span>工藝筆記</span>
      </div>

      <header className={styles.hero} data-enter>
        <p className={styles.eyebrow}>訂製之前，配戴之後</p>
        <h1>戒圍與珠寶保養指南</h1>
        <p className={styles.lead}>先分清楚尺寸怎麼記，再確認作品怎麼照顧。這裡以毫米（mm）說明內徑與內周長，並整理不同寶石與表面處理的保養界線。</p>
        <Link href="/inquiry" prefetch={false} className={`btn-cta-outline ${styles.button}`}>詢問尺寸與保養</Link>
      </header>

      <div className={styles.readingGrid}>
        <nav className={styles.contents} aria-label="指南目錄">
          <p>本頁目錄</p>
          <ol>
            <li><a href="#ring-size"><span aria-hidden="true">01</span> 戒圍記錄</a></li>
            <li><a href="#care"><span aria-hidden="true">02</span> 日常保養</a></li>
            <li><a href="#sources"><span aria-hidden="true">03</span> 參考來源</a></li>
          </ol>
        </nav>

        <article className={styles.article} aria-label="戒圍與保養內容">
          <section aria-labelledby="ring-size">
            <p className={styles.chapter}>01 / 戒圍</p>
            <h2 id="ring-size" tabIndex={-1}>合手，從記對尺寸開始</h2>
            <p>「幾號戒圍」與「幾毫米」不是同一種記錄。提供尺寸時，請寫清楚是內徑還是內周長，並保留原始 mm 數值；不同品牌或款式的標示，不宜直接互套。</p>
            <table className={styles.table}>
              <caption>兩種尺寸記錄，單位都是 mm</caption>
              <thead><tr><th scope="col">記錄項目</th><th scope="col">怎麼理解</th></tr></thead>
              <tbody>
                <tr><th scope="row">內徑</th><td>戒指內側穿過圓心的直線距離。不要把戒壁厚度或外側直徑一起量進去。</td></tr>
                <tr><th scope="row">內周長</th><td>沿戒指內側繞一圈的長度。它和內徑是不同數值，不能只寫「直徑／周長」而省略是哪一項。</td></tr>
              </tbody>
            </table>

            <h3>試戴前，先留下這三個資訊</h3>
            <ol className={styles.steps}>
              <li><strong>配戴的手與手指。</strong>記下平日配戴位置，以及不同時間量到的結果；若溫度、活動後或手指腫脹時數值有差異，一併告知專業人員。</li>
              <li><strong>目前合適戒指的款式與寬度。</strong>寬版戒指、較突出的指節、內側弧度與配戴鬆緊偏好，都值得在試戴時一起確認，不用自行加減固定號數。</li>
              <li><strong>尺寸的來源。</strong>既有戒指、量測工具、紙條或線的記錄方式不同；紙條重疊、鬆緊與讀值都可能帶來誤差，請說明使用的方法。</li>
            </ol>
            <aside className={styles.note} aria-label="量測提醒">
              <p><strong>保留記錄，讓實際試戴決定。</strong>若多次結果不同，請帶記錄與合適的既有戒指，向珠寶專業人員確認。螢幕或列印內容可能縮放，本頁不能當作量測尺，也不提供跨制式精準換算。</p>
            </aside>
            <p className={styles.sourceNote}>量測及寬度考量參考 <a href="#fit-source">GIA 戒圍指南</a>，款式與列印比例參考 <a href="#size-source">Tiffany 戒圍指南</a>；實際適配仍需實物確認。</p>
          </section>

          <section aria-labelledby="care">
            <p className={styles.chapter}>02 / 保養</p>
            <h2 id="care" tabIndex={-1}>先辨識材質，再選清潔方式</h2>
            <p>清潔方法不能只看「金、銀或鉑金」。寶石、鍍層、填充處理、黏著與鑲嵌牢固程度，也會改變適合的做法。材質或處理方式不明時，先詢問，不自行嘗試清潔劑。</p>
            <table className={styles.table}>
              <caption>依作品狀況分開照顧</caption>
              <thead><tr><th scope="col">材質／狀況</th><th scope="col">保守的日常做法</th></tr></thead>
              <tbody>
                <tr><th scope="row">金、銀、鉑金及表面處理</th><td>可先以乾淨柔布輕拭表面。若有鍍層、作舊或鑲嵌寶石，先確認處理方式；避免自行用牙膏、研磨粉、漂白水或強力清潔劑。<a href="#care-source" className={styles.citation}>保養來源</a></td></tr>
                <tr><th scope="row">珍珠</th><td>配戴後以非常柔軟、乾淨的布輕拭。避免香水等化學品直接接觸，不用超音波或蒸氣清洗；串線、黏著及清潔需求另請專業人員確認。<a href="#pearl-source" className={styles.citation}>珍珠來源</a></td></tr>
                <tr><th scope="row">祖母綠</th><td>裂隙與填充處理會影響耐受性，不自行使用超音波、蒸氣或高熱；先確認寶石處理及鑲嵌狀況，再決定清潔方式。<a href="#emerald-source" className={styles.citation}>祖母綠來源</a></td></tr>
                <tr><th scope="row">蛋白石</th><td>避免高熱、溫度驟變及刺激性化學品；不把其他寶石的清潔方式直接套用。清潔前先確認是否有處理、拼合或黏著結構。<a href="#opal-source" className={styles.citation}>蛋白石來源</a></td></tr>
              </tbody>
            </table>
            <h3>鬆動或受損，先停下來</h3>
            <p>若發現鬆石、裂痕、爪位變形或容易勾住衣物，先停止自行清潔，交由珠寶專業人員檢查。即使寶石本身較堅硬，也不能據此推定整件作品適合超音波或蒸氣清潔。<a href="#care-source" className={styles.citation}>鑲嵌與清潔來源</a></p>
            <div className={styles.question}>
              <h3>把作品狀況帶進對話</h3>
              <p>詢問時可先說明配戴手指、戒款寬度，以及已知的金屬、寶石或表面處理；再於對話中確認是否需要實物檢查。</p>
              <Link href="/inquiry" prefetch={false} className={`btn-cta-outline ${styles.button}`}>詢問尺寸與保養</Link>
            </div>
          </section>

          <section aria-labelledby="sources" className={styles.sources}>
            <p className={styles.chapter}>03 / 來源</p>
            <h2 id="sources" tabIndex={-1}>查閱資料與適用範圍</h2>
            <p>資料查閱日期：<time dateTime="2026-12-01">2026 年 12 月 1 日</time>。以下是一般教育資訊，個別作品的材質、處理與構造仍需確認。</p>
            <ul>
              {sources.map(source => <li key={source.id} id={source.id} tabIndex={-1}>
                <a href={source.href} rel="noreferrer">{source.label}</a>
                <p>{source.topic}</p>
              </li>)}
            </ul>
          </section>
        </article>
      </div>
    </main>
  )
}
