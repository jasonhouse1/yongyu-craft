"use client";
/**
 * 頁面頂部導覽（#64 About/Contact 最小掛載）：保留原頁面導覽的外觀與連結，加上 K13 入口。
 * - 只收已在伺服器翻譯好的純字串與公開 DTO；不接觸 translator、語言包或 loader。
 * - 桌機：原文字連結不變。手機（≤640）：文字連結收進「目錄」側欄（H 構圖）。
 * - 目前只有 zh-TW 公開：options 只有一筆 → LanguageEntry 不顯示語言入口（不做假切換）。
 *   多語系路由尚未實作，prepare 一律拒絕；開通其他語系前必須先換成真正的路由切換。
 */
import Link from "next/link";
import { LanguageEntry, type LanguageEntryLabels, type LocaleOption, type NavItem } from "./LanguageEntry";
import s from "./PageNav.module.css";

export interface PageNavProps {
  readonly brand: string;
  readonly items: readonly NavItem[];
  readonly options: readonly LocaleOption[];
  readonly current: string;
  readonly labels: LanguageEntryLabels;
}

const notAvailable = () => Promise.reject(new Error("多語系路由尚未實作（#63 後續切片）"));

export function PageNav({ brand, items, options, current, labels }: PageNavProps) {
  return (
    <nav style={{
      position: "fixed", top: 0, left: 0, right: 0, zIndex: 50,
      padding: "1.5rem 3rem", display: "flex", justifyContent: "space-between", alignItems: "center",
      backgroundColor: "rgba(8,7,6,0.85)", backdropFilter: "blur(12px)",
      borderBottom: "1px solid rgba(196,154,90,0.08)",
    }} className={s.nav}>
      <Link href="/" style={{ fontFamily: "var(--font-noto-serif-tc)", fontSize: "1rem", letterSpacing: "0.15em", color: "#C49A5A" }}>
        {brand}
      </Link>
      <div className={s.right}>
        <div className={s.links} style={{ display: "flex", gap: "2.5rem" }}>
          {items.map((item) => (
            <Link key={item.href} href={item.href} className="nav-link-hero" aria-current={item.current ? "page" : undefined}
              style={{ fontSize: "0.875rem", letterSpacing: "0.15em", color: "#C8C4BE", fontWeight: 300, opacity: item.current ? 1 : 0.7 }}>
              {item.label}
            </Link>
          ))}
        </div>
        <LanguageEntry
          options={options}
          current={current}
          prepare={notAvailable}
          labels={labels}
          navItems={items}
          renderLink={(item, p) => <Link href={item.href} className={p.className} onClick={p.onClick} aria-current={p["aria-current"]}>{p.children}</Link>}
        />
      </div>
    </nav>
  );
}
