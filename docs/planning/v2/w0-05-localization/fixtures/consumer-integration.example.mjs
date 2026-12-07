// W0-05 K13 消費端接入範例（A-09 前台/SEO、B-07 會員通知、F-08 Translation Studio）
// 跑法：node --test docs/planning/v2/w0-05-localization/fixtures/*.mjs
// 目的：示範各路線如何「對照 K13 契約 + fixtures 以 mock 開發」而不需真引擎；以 test 斷言各自依賴的不變量。
// 界限：mock/參考用法，非真實 runtime；真 DB/API/SSR/瀏覽器/CDN = NOT_RUN。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(readFileSync(join(here, "locale-registry.fixtures.json"), "utf8"));
const REG = { locales: fx.locales, defaultLocale: fx._meta.defaultLocale };
const SRC = fx.sourceRegistry, TR = fx.translations;

// —— 消費端共用小工具（各路線對契約的最小接線，非引擎實作）——
const canUse = (src, tr) => !!tr && ["reviewed", "published"].includes(tr.status) && tr.sourceHash === src.hash;
function resolveWithFallback(key, locale) {
  let cur = locale, g = 0;
  while (cur && g++ < 20) {
    const tr = TR[`${key}|${cur}`];
    if (canUse(SRC[key], tr)) return { value: tr.value, usedLocale: cur };
    cur = REG.locales[cur] ? REG.locales[cur].fallback : null;
  }
  return { value: SRC[key].source, usedLocale: REG.defaultLocale };
}
function render(message, params = {}) {
  for (const [k, v] of Object.entries(params)) if (typeof v === "string" && /[<>]/.test(v)) throw new Error(`注入拒絕: ${k}`);
  return message.replace(/\{(\w+)\}/g, (_, n) => { if (!(n in params)) throw new Error(`缺參數: ${n}`); return String(params[n]); });
}
const fmtMoney = (amount, currency, locale) => {
  const [i, f] = amount.split(".");
  const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, locale === "de" ? "." : ",");
  return { display: `${g}.${f} ${currency}`, rawValue: amount, currency };
};

// ===== A-09 前台 locale / SEO =====
test("A-09：hreflang/sitemap 只列已核准+啟用語系，未公開測試語系不外洩", () => {
  const seo = Object.entries(REG.locales).filter(([, v]) => v.enabled && v.approved).map(([k]) => k);
  assert.equal(seo.length, 11);
  assert.ok(!seo.includes("zz-ZZ")); // 第 12 未公開語系不進公開 SEO
  // 入口中立：不以 locale 代碼當顯示標籤（用 endonym），tooltip 走 key（此處略）
  assert.equal(REG.locales["ar"].dir, "rtl");
});
test("A-09：頁面文字缺譯走 fallback 鏈，不露 key、不空白", () => {
  const r = resolveWithFallback("nav.catalog.title", "fr"); // fr 無翻譯 → fr.fallback=en
  assert.equal(r.value, "Collection");
  assert.equal(r.usedLocale, "en");
  const html = { lang: "ar", dir: REG.locales["ar"].dir };
  assert.equal(html.dir, "rtl");
});

// ===== B-07 會員通知 =====
test("B-07：以會員語系渲染通知，記錄實際發出版本；金額值/機器 id 不因語言改", () => {
  const member = { id: "mem_1", localePref: "en", orderId: "ord_001" };
  const amount = fmtMoney("92000.00", "TWD", member.localePref);
  const body = render("Payment received: {amount}, order {orderId}", { amount: amount.display, orderId: member.orderId });
  const sentSnapshot = { locale: member.localePref, key: "notify.paymentReceived", renderedBody: body, amountRaw: amount.rawValue, currency: amount.currency };
  assert.equal(sentSnapshot.amountRaw, "92000.00");   // 值不因語言改
  assert.equal(sentSnapshot.currency, "TWD");
  assert.ok(body.includes("ord_001"));                 // 機器 id 原樣（不翻譯）
  // 同一通知改用 de 語系：顯示分組不同但 rawValue 仍不變（通知記實際發出版本）
  const de = fmtMoney("92000.00", "TWD", "de");
  assert.notEqual(de.display, amount.display);
  assert.equal(de.rawValue, "92000.00");
});

// ===== F-08 Translation Studio =====
function scanNeedsWork(locale, keys) {
  const out = { missing: [], stale: [], draft: [] };
  for (const key of keys) {
    const tr = TR[`${key}|${locale}`];
    if (!tr) out.missing.push(key);
    else if (tr.sourceHash !== SRC[key].hash) out.stale.push(key);
    else if (tr.status === "draft") out.draft.push(key);
  }
  return out;
}
const localImportProvider = (segs) => segs.map(s => ({ ...s, value: s.imported, status: "draft", authority: "human-import" })); // 無外部服務
function studioPublish(src, current, incoming) {
  if (incoming.sourceHash !== src.hash) throw new Error("stale 不可發布");
  if (incoming.status === "draft") throw new Error("draft 須先 reviewed");
  if (current && current.status === "published" && current.authority === "human" && incoming.authority === "ai") throw new Error("不得覆蓋人工核准");
  return { ...incoming, status: "published" };
}
test("F-08：掃描缺譯/過期/草稿，local-import 產生草稿（無外部服務）", () => {
  const scan = scanNeedsWork("ar", ["nav.catalog.title", "checkout.dueLabel", "legal.terms.title"]);
  assert.deepEqual(scan.missing, ["legal.terms.title"]); // ar 無此翻譯
  assert.deepEqual(scan.draft, ["nav.catalog.title", "checkout.dueLabel"]); // 皆 draft
  const drafts = localImportProvider([{ key: "legal.terms.title", locale: "ar", imported: "الشروط" }]);
  assert.equal(drafts[0].status, "draft");
  assert.equal(drafts[0].authority, "human-import");
});
test("F-08：發布守衛—stale/draft 阻擋、AI 不覆蓋人工核准、reviewed 新版可發布", () => {
  assert.throws(() => studioPublish(SRC["legal.terms.title"], null, TR["legal.terms.title|en"]), /stale/); // en sourceHash 舊
  assert.throws(() => studioPublish(SRC["nav.catalog.title"], null, TR["nav.catalog.title|ar"]), /reviewed/); // draft
  const cur = TR["nav.catalog.title|en"]; // human published
  assert.throws(() => studioPublish(SRC["nav.catalog.title"], cur, { value: "X", status: "reviewed", sourceHash: "h-nav-1", authority: "ai" }), /覆蓋人工/);
  const ok = studioPublish(SRC["nav.catalog.title"], null, TR["nav.catalog.title|ja-JP"]); // reviewed + 同 hash
  assert.equal(ok.status, "published");
});
