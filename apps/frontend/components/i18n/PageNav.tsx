"use client";
/**
 * 頁面頂部導覽（#64 About/Contact 最小掛載；S3-X02 備援）：保留原頁面導覽的外觀與連結，加上 K13 入口。
 * - 只收已在伺服器翻譯好的純字串與公開 DTO；不接觸 translator、語言包或 loader。
 * - 桌機：原文字連結不變。手機（≤640）：hydration 完成後文字連結才收進「目錄」側欄（H 構圖）。
 * - 原生備援：JS 未載入／停用／hydration 失敗時 nav 沒有 data-js → 原文字連結保持可見可用、目錄鈕不出現。
 * - 焦點備援：兩個入口都不可見時（zh-only 從手機跨到桌機），焦點交給可見的「目前頁」連結，否則品牌連結。
 * - 目前只有 zh-TW：options 由 SiteNav 固定為當前語系一筆 → 語言入口不顯示（不做假切換）。
 *   多語系路由尚未實作，prepare 一律拒絕；開通其他語系前必須先換成真正的路由切換。
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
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
const shown = (el: HTMLElement | null | undefined): el is HTMLElement => !!el && el.getClientRects().length > 0;

export function PageNav({ brand, items, options, current, labels }: PageNavProps) {
  const navRef = useRef<HTMLElement>(null);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  // 反向跨斷點（桌機→手機）：焦點若停在即將被收起的文字連結上，瀏覽器會把焦點丟回 body（focus fixup）。
  // 記住「最後一個取得焦點的元素」，斷點切換後若它是已隱藏的導覽連結、而焦點已掉到 body，就移到可見的目錄鈕。
  useEffect(() => {
    let last: Element | null = null;
    const onFocusIn = (e: FocusEvent) => { last = e.target as Element; };
    const mq = window.matchMedia("(max-width: 640px)");
    const onChange = () => requestAnimationFrame(() => {
      const nav = navRef.current;
      const links = nav?.querySelector("[data-pn-links]");
      if (!nav || !links || !last || !links.contains(last) || shown(last as HTMLElement)) return;
      const active = document.activeElement;
      if (active && active !== document.body && active !== last) return; // 使用者已把焦點移去別處
      const btn = Array.from(nav.querySelectorAll<HTMLElement>("button")).find(shown);
      (btn ?? nav.querySelector<HTMLElement>("[data-pn-brand]"))?.focus();
    });
    document.addEventListener("focusin", onFocusIn);
    mq.addEventListener("change", onChange);
    window.addEventListener("resize", onChange);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      mq.removeEventListener("change", onChange);
      window.removeEventListener("resize", onChange);
    };
  }, []);

  const focusFallback = useCallback(() => {
    const nav = navRef.current;
    const cur = nav?.querySelector<HTMLElement>('[data-pn-links] a[aria-current="page"]');
    if (shown(cur)) return cur;
    const brandLink = nav?.querySelector<HTMLElement>("[data-pn-brand]");
    return shown(brandLink) ? brandLink : null;
  }, []);

  return (
    <nav ref={navRef} data-js={hydrated ? "" : undefined} style={{
      position: "fixed", top: 0, left: 0, right: 0, zIndex: 50,
      padding: "1.5rem 3rem", display: "flex", justifyContent: "space-between", alignItems: "center",
      backgroundColor: "rgba(8,7,6,0.85)", backdropFilter: "blur(12px)",
      borderBottom: "1px solid rgba(196,154,90,0.08)",
    }} className={s.nav}>
      <Link href="/" data-pn-brand="" style={{ fontFamily: "var(--font-noto-serif-tc)", fontSize: "1rem", letterSpacing: "0.15em", color: "#C49A5A" }}>
        {brand}
      </Link>
      <div className={s.right}>
        <div className={s.links} data-pn-links="" style={{ display: "flex", gap: "2.5rem" }}>
          {items.map((item) => (
            <Link key={item.href} href={item.href} className="nav-link-hero" aria-current={item.current ? "page" : undefined}
              style={{ fontSize: "0.875rem", letterSpacing: "0.15em", color: "#C8C4BE", fontWeight: 300, opacity: item.current ? 1 : 0.7 }}>
              {item.label}
            </Link>
          ))}
        </div>
        <div className={s.entry}>
          <LanguageEntry
            options={options}
            current={current}
            prepare={notAvailable}
            labels={labels}
            navItems={items}
            focusFallback={focusFallback}
            renderLink={(item, p) => <Link href={item.href} className={p.className} onClick={p.onClick} aria-current={p["aria-current"]}>{p.children}</Link>}
          />
        </div>
      </div>
    </nav>
  );
}
