// W0-05 K13 消費端接入範例（A-09 前台/SEO、B-07 會員通知、F-08 Translation Studio）
// 跑法：node --test docs/planning/v2/w0-05-localization/fixtures/*.mjs
// 目的：示範各路線「對 K13 契約 + fixtures 以 mock 開發」；**共用 k13-reference.mjs guard**，不自造分歧版本（R1-F 點名）。
// 界限：mock/參考用法，非真 runtime；真 DB/API/SSR/瀏覽器/CDN/完整 CLDR = NOT_RUN。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  publicSeoLocales, resolveForRuntime, selectPack, resolveMessage,
  formatMoneyRaw, buildSentRecord, canPublish, publishTranslation, needsRetranslation,
} from "./k13-reference.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(readFileSync(join(here, "locale-registry.fixtures.json"), "utf8"));
const R = { locales: fx.locales, defaultLocale: fx._meta.defaultLocale };
const SRC = fx.sourceRegistry, TR = fx.translations;

// ===== A-09 前台 locale / SEO =====
test("A-09：hreflang/sitemap 只列已核准+啟用語系，第 12 未公開語系不外洩；公開 runtime 缺譯走 fallback 不露 key", () => {
  const seo = publicSeoLocales(R);
  assert.equal(seo.length, 11);
  assert.ok(!seo.includes("zz-ZZ"));
  const r = resolveForRuntime(TR, SRC, "nav.catalog.title", "fr", R, { mode: "public" }); // fr 無譯 → fallback en（已發布）
  assert.equal(r.value, "Collection");
  assert.equal(r.usedLocale, "en");
  assert.equal(r.mixedLanguage, true); // 回退即標混語，不當「已翻譯」
  assert.equal(R.locales["ar"].dir, "rtl");
});

// ===== B-07 會員通知 =====
test("B-07：template 來自 pack、記不可變發出版本；金額 rawValue/currency 與機器 id 不因語言改", () => {
  const member = { id: "mem_1", localePref: "en", orderId: "ord_001" };
  const money = formatMoneyRaw("92000.00", "TWD");
  const template = TR["notify.paymentReceived|en"].value; // 由 pack/來源取，不硬編
  const rec = buildSentRecord({
    messageId: "ntf_1", template, templateVersion: fx.packs["member|en"].templateVersion,
    params: { amount: money.displaySimplified, orderId: member.orderId },
    requestedLocale: member.localePref, usedLocale: member.localePref,
    packVersion: fx.packs["member|en"].version, rawValues: { amount: money.rawValue, currency: money.currency }, at: "2026-12-07T00:00:00Z",
  });
  assert.equal(rec.rawValues.amount, "92000.00");   // 值不因語言改
  assert.equal(rec.rawValues.currency, "TWD");
  assert.equal(rec.usedLocale, "en");
  assert.ok(rec.renderedBody.includes("ord_001")); // 機器 id 原樣
  assert.equal(money.cldr, "NOT_RUN");              // 不假造完整 CLDR
  assert.throws(() => { rec.rawValues.amount = "0.00"; }, TypeError); // 舊單據不可變，改偏好不回寫
});

// ===== F-08 Translation Studio =====
function scanNeedsWork(locale, keys) {
  const out = { missing: [], stale: [], draftOrUnapproved: [] };
  for (const key of keys) {
    const tr = TR[`${key}|${locale}`];
    if (!tr) out.missing.push(key);
    else if (needsRetranslation(SRC[key], tr)) out.stale.push(key);
    else if (!canPublish(SRC[key], tr)) out.draftOrUnapproved.push(key); // draft/AI 自審/未知狀態
  }
  return out;
}
const localImportProvider = (segs) => segs.map(s => ({ ...s, value: s.imported, status: "draft", authority: "human-import" })); // 無外部服務；仍須人工 review

test("F-08：掃描缺譯/過期/未核准；local-import 產草稿（無外部服務、仍須人工 review）", () => {
  const scan = scanNeedsWork("ar", ["nav.catalog.title", "checkout.dueLabel", "legal.terms.title"]);
  assert.deepEqual(scan.missing, ["legal.terms.title"]);
  assert.deepEqual(scan.draftOrUnapproved, ["nav.catalog.title", "checkout.dueLabel"]);
  const drafts = localImportProvider([{ key: "legal.terms.title", locale: "ar", imported: "الشروط" }]);
  assert.equal(drafts[0].status, "draft");
  assert.equal(canPublish(SRC["legal.terms.title"], { ...drafts[0], sourceHash: SRC["legal.terms.title"].hash }), false); // 匯入草稿未經人工 review 不可發布
});
test("F-08：發布守衛共用 k13-reference——stale/draft/AI 自審阻擋、人工 reviewed 可發布", () => {
  assert.throws(() => publishTranslation(SRC["legal.terms.title"], null, TR["legal.terms.title|en"]), /stale/);
  assert.throws(() => publishTranslation(SRC["nav.catalog.title"], null, TR["nav.catalog.title|ar"]), /draft/);
  assert.throws(() => publishTranslation(SRC["checkout.dueLabel"], null, TR["checkout.dueLabel|fr"]), /人工審核人/); // AI 自標 reviewed
  const ok = publishTranslation(SRC["nav.catalog.title"], null, TR["nav.catalog.title|ja-JP"]); // reviewed + 人工 + 新鮮
  assert.equal(ok.status, "published");
});
