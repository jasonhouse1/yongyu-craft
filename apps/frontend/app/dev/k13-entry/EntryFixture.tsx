"use client";
// K13 S2 fixture 互動殼：模擬切換（ok/slow/fail），顯示目前語系、dir、表單狀態是否保留。只用於開發驗證。
import { useState } from "react";
import { LanguageEntry, type LocaleOption } from "@/components/i18n/LanguageEntry";

const LABELS = {
  languageOpen: "切換語言", language: "語言", indexOpen: "開啟目錄", index: "目錄", close: "關閉",
  switching: "正在切換為 {name}", switched: "已切換為 {name}", failed: "無法切換為 {name}，仍維持 {current}", retry: "重試",
};
const NAV = [
  { href: "/works", label: "作品" }, { href: "/about", label: "關於" }, { href: "/contact", label: "聯絡" }, { href: "/inquiry", label: "詢價" },
];

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((res, rej) => {
  const t = setTimeout(res, ms);
  signal.addEventListener("abort", () => { clearTimeout(t); rej(new DOMException("aborted", "AbortError")); });
});

export function EntryFixture({ options, mode, variant }: { options: LocaleOption[]; mode: "ok" | "slow" | "fail"; variant: "site" | "operate" }) {
  const [current, setCurrent] = useState(options[0]?.code ?? "zh-TW");
  const [log, setLog] = useState<string[]>([]);
  const dir = options.find((o) => o.code === current)?.dir ?? "ltr";
  // 兩段式：prepare 只模擬載入（無副作用），回傳的 commit 才套用
  const prepare = async (code: string, signal: AbortSignal) => {
    setLog((l) => [...l, `prepare ${code}`]);
    await wait(mode === "slow" ? 1800 : 250, signal);
    if (mode === "fail") throw new Error("fixture: pack 503");
    return () => { setCurrent(code); setLog((l) => [...l, `commit ${code}`]); };
  };
  return (
    <div lang={current} dir={dir} style={{ minHeight: "100vh", background: "#080706", color: "#F0EBE0" }}>
      <nav data-fixture-nav style={{
        position: "fixed", top: 0, left: 0, right: 0, zIndex: 50, padding: "0.75rem clamp(1rem, 4vw, 3rem)",
        display: "flex", justifyContent: "space-between", alignItems: "center",
        backgroundColor: "rgba(8,7,6,0.85)", backdropFilter: "blur(12px)", borderBottom: "1px solid rgba(196,154,90,0.08)",
      }}>
        <span style={{ direction: "ltr", unicodeBidi: "isolate", color: "#C49A5A", letterSpacing: "0.15em", fontFamily: "var(--font-noto-serif-tc)" }}>永裕工藝</span>
        <div style={{ display: "flex", alignItems: "center", gap: "1.5rem" }}>
          <div className="k13-fixture-links" style={{ display: "flex", gap: "1.5rem" }}>
            {NAV.map((n) => <a key={n.href} href={n.href} style={{ color: "#C8C4BE", fontSize: "0.85rem", letterSpacing: "0.15em" }}>{n.label}</a>)}
          </div>
          <LanguageEntry variant={variant} options={options} current={current} labels={LABELS} navItems={NAV}
            prepare={prepare} />
        </div>
      </nav>
      <style>{`@media (max-width: 640px) { .k13-fixture-links { display: none !important; } }`}</style>
      <main style={{ padding: "6rem clamp(1rem, 4vw, 3rem) 3rem", maxWidth: 720 }}>
        <h1 style={{ fontSize: "1.1rem", letterSpacing: "0.1em" }}>K13 S2 語言入口 fixture（開發用）</h1>
        <p data-testid="state">current={current} dir={dir} mode={mode} variant={variant}</p>
        <label style={{ display: "block", marginTop: "1rem" }}>未儲存表單（切換後應保留）
          <input data-testid="draft" style={{ display: "block", marginTop: 4, width: "100%", padding: 8, background: "#111010", color: "#F0EBE0", border: "1px solid #333" }} />
        </label>
        <p lang="vi" style={{ marginTop: "1rem" }}>Tiếng Việt: Nghệ nhân chế tác trang sức thủ công</p>
        <pre data-testid="log" style={{ fontSize: 12, opacity: 0.7 }}>{log.join("\n")}</pre>
        <div style={{ height: "150vh" }} />
      </main>
    </div>
  );
}
