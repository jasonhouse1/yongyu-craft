/**
 * 關閉狀態的中性 glyph（#63 S2）：不含任何語言文字、不用國旗。
 * R2 圖示為首選候選但未定稿 → 這裡只是可替換的預設 token；定稿後由 LanguageEntry 的 glyph slot 傳入替換。
 * 造型：兩行長短不一的橫線＋一個小圓點，暗示「文字／語言」而不指涉任何特定語言。
 */
export function DefaultGlyph({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
      <path d="M3 7h9M3 12.5h14" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <circle cx="15.5" cy="7" r="1.4" fill="currentColor" />
    </svg>
  );
}

/**
 * 目錄入口 glyph（手機第一層）：左側短刻度＋右側長短線，呼應編號目錄（01／02／03）；不使用常見漢堡三橫線。
 * 同樣是可替換 token，定稿由 PO 藝術審決定。
 */
export function IndexGlyph({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
      <path d="M3 6h1.5M3 10h1.5M3 14h1.5M7.5 6H17M7.5 10h6.5M7.5 14H16" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}
