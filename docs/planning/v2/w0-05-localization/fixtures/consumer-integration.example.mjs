// W0-05 K13 消費端接入範例（A-09 前台/SEO、B-07 會員通知、F-08 Translation Studio）
// 跑法：node --test docs/planning/v2/w0-05-localization/fixtures/*.mjs
// 目的：示範各路線「對 K13 契約 + fixtures 以 mock 開發」；共用 lib/k13-reference.mjs guard，不自造分歧版本。
// 界限：mock/參考用法，非真 runtime；真 DB/API/SSR/瀏覽器/CDN/ACL/完整 CLDR = NOT_RUN。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  publicSeoLocales, resolveForRuntime, formatMoneyLocale, buildSentRecord,
  canPublish, publishTranslation, needsRetranslation,
} from "./lib/k13-reference.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(readFileSync(join(here, "locale-registry.fixtures.json"), "utf8"));
const R = { locales: fx.locales, defaultLocale: fx._meta.defaultLocale };
const SRC = fx.sourceRegistry, TR = fx.translations, REV = fx.reviewers;

// ===== A-09 前台 locale / SEO =====
test("A-09：hreflang/sitemap 只列公開語系；公開 runtime 缺譯走 fallback、標混語且 dir 依實際內容", () => {
  const seo = publicSeoLocales(R);
  assert.equal(seo.length, 11);
  assert.ok(!seo.includes("zz-ZZ"));
  const r = resolveForRuntime(TR, SRC, "nav.catalog.title", "fr", R, { mode: "public", reviewers: REV });
  assert.equal(r.value, "Collection");
  assert.equal(r.usedLocale, "en");
  assert.equal(r.mixedLanguage, true);   // 回退即標混語，不當「已翻譯」
  assert.equal(r.dir, "ltr");
});

// ===== B-07 會員通知 =====
test("B-07：通知版本證據由實際 pack + template key 推導；金額原值/幣別與機器 id 不因語言改", () => {
  const money = formatMoneyLocale("92000.00", "TWD", "en");
  const rec = buildSentRecord({
    messageId: "ntf_1", at: "2026-12-07T00:00:00Z", pack: fx.packs["member|en"], templateKey: "notify.paymentReceived",
    sourceRegistry: SRC, translations: TR, reviewers: REV, requestedLocale: "en",
    params: { amount: money.display, orderId: "ord_001" }, rawValues: { amount: money.rawValue, currency: money.currency },
  });
  assert.equal(rec.packVersion, fx.packs["member|en"].version);  // 非呼叫端自填
  assert.equal(rec.templateSourceHash, TR["notify.paymentReceived|en"].sourceHash);
  assert.equal(rec.rawValues.amount, "92000.00");
  assert.equal(rec.rawValues.currency, "TWD");
  assert.ok(rec.renderedBody.includes("ord_001"));
  assert.throws(() => { rec.rawValues.amount = "0.00"; }, TypeError); // 舊單據不可變，改偏好不回寫
});

// ===== F-08 Translation Studio =====
function scanNeedsWork(locale, keys) {
  const out = { missing: [], stale: [], notApproved: [] };
  for (const key of keys) {
    const tr = TR[`${key}|${locale}`];
    if (!tr) out.missing.push(key);
    else if (needsRetranslation(SRC[key], tr) || tr.status === "stale") out.stale.push(key);
    else if (!canPublish(SRC[key], tr, REV)) out.notApproved.push(key); // draft/AI 身分/停用審核人/未知狀態
  }
  return out;
}
const localImportProvider = (segs) => segs.map(s => ({ ...s, value: s.imported, status: "draft", authority: "human-import" })); // 無外部服務；仍須人工 review

test("F-08：掃描缺譯/過期/未核准（含同 hash 的 stale、AI 身分審核）；local-import 草稿不可直接發布", () => {
  assert.deepEqual(scanNeedsWork("ar", ["nav.catalog.title", "checkout.dueLabel", "legal.terms.title"]),
    { missing: ["legal.terms.title"], stale: [], notApproved: ["nav.catalog.title", "checkout.dueLabel"] });
  assert.deepEqual(scanNeedsWork("ja-JP", ["cart.items.count"]).stale, ["cart.items.count"]);
  assert.deepEqual(scanNeedsWork("zh-CN", ["nav.catalog.title"]).notApproved, ["nav.catalog.title"]);
  const drafts = localImportProvider([{ key: "legal.terms.title", locale: "ar", imported: "الشروط" }]);
  assert.equal(canPublish(SRC["legal.terms.title"], { ...drafts[0], sourceHash: SRC["legal.terms.title"].hash }, REV), false);
});
test("F-08：發布守衛共用 lib——只允許可信人工 reviewed→published", () => {
  assert.throws(() => publishTranslation(SRC["legal.terms.title"], null, TR["legal.terms.title|en"], REV), /reviewed→published/);
  assert.throws(() => publishTranslation(SRC["nav.catalog.title"], null, TR["nav.catalog.title|ar"], REV), /reviewed→published/);
  assert.throws(() => publishTranslation(SRC["checkout.dueLabel"], null, TR["checkout.dueLabel|fr"], REV), /可信人工審核人/);
  assert.equal(publishTranslation(SRC["nav.catalog.title"], null, TR["nav.catalog.title|ja-JP"], REV).published.status, "published");
});
