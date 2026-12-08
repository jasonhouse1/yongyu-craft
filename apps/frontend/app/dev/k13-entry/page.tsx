/**
 * K13 S2 開發用 fixture（#63）：只在非 production 環境存在；production 一律 404、noindex。
 * 用途：真 Next SSR/hydration 下驗證混合 H 語言入口（寬度、RTL、鍵盤、狀態保留、失敗/慢速）。
 * 這不是正式頁面、不掛任何既有導覽；選項清單為 fixture（含未公開語系），正式入口只會拿到發布門允許的公開 DTO。
 */
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { LOCALE_REGISTRY } from "@/lib/i18n/registry";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  // X03：fixture 只能在非 production 的分支裡「動態」匯入。建置時 NODE_ENV 被代換為常數，webpack 會整段剔除這個分支，
  // production 的 .next/static 就不會產生 fixture 的 client chunk（CI 47848332642 曾驗出可公開下載的 fixture chunk）。
  if (process.env.NODE_ENV !== "production") {
    const { EntryFixture } = await import("./EntryFixture");
    const sp = await searchParams;
    const count = sp.locales === "1" ? 1 : sp.locales === "2" ? 2 : 11;
    const options = LOCALE_REGISTRY.order.slice(0, count === 2 ? 1 : count).map((c) => {
      const l = LOCALE_REGISTRY.locales[c];
      return { code: l.code, endonym: l.endonym, dir: l.dir };
    });
    if (count === 2) options.push({ code: "en", endonym: "English", dir: "ltr" });
    const mode = sp.mode === "slow" || sp.mode === "fail" ? sp.mode : "ok";
    const variant = sp.variant === "operate" ? "operate" : "site";
    return <EntryFixture options={options} mode={mode} variant={variant} />;
  }
  notFound();
}
