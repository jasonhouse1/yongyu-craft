// W0-05 K13 在地化引擎 fixture 驗證器（node:test，純 Node、無依賴）
// 跑法：node --test docs/planning/v2/w0-05-localization/fixtures/*.mjs
// 原則：共享 k13-reference.mjs 的參考函式（防 consumer/reference 分歧，R1-F 點名），對**錯誤輸入斷言拒絕**（反套套邏輯）。
// 界限：非真實瀏覽器/DB/API/安全/CLDR 驗證；真 ACL/CDN/atomic switch/完整 CLDR/RTL 像素 = NOT_RUN。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  canPublish, publishTranslation, pageCanPublish, addLocale, applySourceRevision,
  isPublicLocale, publicSeoLocales, assertPublicLocale, resolveForRuntime, selectPack,
  resolveMessage, escapeText, formatMoneyRaw, buildSentRecord,
} from "./k13-reference.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(readFileSync(join(here, "locale-registry.fixtures.json"), "utf8"));
const R = { locales: fx.locales, defaultLocale: fx._meta.defaultLocale };
const SRC = fx.sourceRegistry, TR = fx.translations;

// ========================= 正向 A–H =========================
test("A 擴充性：加第 12 語系只增 registry 一筆，不複製頁面、不給 source key 加語言欄位", () => {
  const keysBefore = Object.keys(SRC).sort();
  const shapeBefore = JSON.stringify(SRC);
  const r2 = addLocale(R, fx.hiddenTestLocale.bcp47, fx.hiddenTestLocale);
  assert.equal(Object.keys(r2.locales).length, Object.keys(R.locales).length + 1);
  assert.deepEqual(Object.keys(SRC).sort(), keysBefore);     // source key 集合不變
  assert.equal(JSON.stringify(SRC), shapeBefore);            // 形狀未因加語言而改
});
test("B 增量重譯：改一個 source key 只讓該 key 翻譯 stale，不動其他 key", () => {
  const out = applySourceRevision(SRC, TR, "checkout.dueLabel", "h-due-3");
  assert.deepEqual(out.affectedKeys.sort(), ["checkout.dueLabel|ar", "checkout.dueLabel|en", "checkout.dueLabel|fr"].sort());
  assert.equal(out.translations["nav.catalog.title|en"].status, "published"); // 其他 key 未受影響
  assert.equal(out.translations["checkout.dueLabel|en"].status, "stale");
  assert.equal(out.sourceRegistry["checkout.dueLabel"].rev, SRC["checkout.dueLabel"].rev + 1);
});
test("C 核准保護：有效人工 reviewed 可發布；人工已發布不被 AI 覆蓋", () => {
  assert.equal(canPublish(SRC["nav.catalog.title"], TR["nav.catalog.title|ja-JP"]), true); // reviewed + 人工 + 新鮮
  const published = publishTranslation(SRC["nav.catalog.title"], null, TR["nav.catalog.title|ja-JP"]);
  assert.equal(published.status, "published");
});
test("D 過期阻擋：stale 不可發布；敏感缺核准頁面阻擋發布", () => {
  assert.equal(canPublish(SRC["legal.terms.title"], TR["legal.terms.title|en"]), false); // stale
  const r = pageCanPublish(SRC, TR, "en", ["nav.catalog.title", "legal.terms.title"]);
  assert.equal(r.blocked, true);
  assert.deepEqual(r.missing, ["legal.terms.title"]);
});
test("E 安全/ICU：複數 =0/one/other 正確；注入參數預設 escape 不原樣輸出", () => {
  const msg = TR["cart.items.count|en"].value;
  assert.equal(resolveMessage(msg, { count: 0 }), "Your cart is empty");
  assert.equal(resolveMessage(msg, { count: 1 }), "1 item");
  assert.equal(resolveMessage(msg, { count: 5 }), "5 items");
  const out = resolveMessage("Hi {name}", { name: fx.scenarios.injection.param });
  assert.ok(!out.includes("<script>"));             // 不原樣輸出
  assert.ok(out.includes("&lt;script&gt;"));        // 已轉義
});
test("F 隔離/回退：public 匿名可讀且 cacheKey 含權限範圍；reviewed 不進公開 runtime，退 en", () => {
  const pub = selectPack(fx.packs, "public", "en", { role: "anonymous" });
  assert.equal(pub.cacheKey, "anonymous|public|en|v3");
  assert.equal(pub.private, false);
  const adm = selectPack(fx.packs, "admin", "en", { authenticated: true, role: "admin" });
  assert.equal(adm.private, true);
  assert.notEqual(pub.cacheKey, adm.cacheKey);
  // ja-JP nav 僅 reviewed → 公開 runtime 不顯示，退 fallback en（已發布）
  const run = resolveForRuntime(TR, SRC, "nav.catalog.title", "ja-JP", R, { mode: "public" });
  assert.equal(run.usedLocale, "en");
  assert.equal(run.fallback, true);
  // preview 模式才看得到 reviewed
  const prev = resolveForRuntime(TR, SRC, "nav.catalog.title", "ja-JP", R, { mode: "preview" });
  assert.equal(prev.usedLocale, "ja-JP");
});
test("G 方向/變音：ar=rtl 且帶完整複數類別（結構）；越南變音保留", () => {
  assert.equal(R.locales["ar"].dir, "rtl");
  assert.deepEqual(R.locales["ar"].pluralCategories, ["zero", "one", "two", "few", "many", "other"]); // CLDR 選擇 NOT_RUN
  assert.equal(fx.entityTranslations["work|w1|title|vi-VN"].value, "Nhẫn Lưu Quang");
});
test("H 值不變：切換語系不改 rawValue/currency；完整 CLDR 標 NOT_RUN", () => {
  const s = fx.scenarios.report_amount;
  const a = formatMoneyRaw(s.amount, s.currency);
  assert.equal(a.rawValue, s.amount);
  assert.equal(a.currency, s.currency);
  assert.equal(a.cldr, "NOT_RUN");
});

// ========================= 負對照 F01–F05 =========================
test("[NEG-F01] 發布/核准：AI 自標 reviewed、未知狀態、stale、draft 全不可發布；AI 不覆蓋人工", () => {
  assert.equal(canPublish(SRC["checkout.dueLabel"], TR["checkout.dueLabel|fr"]), false); // AI 自標 reviewed 無人工審核人（敏感）
  assert.equal(canPublish(SRC["nav.catalog.title"], TR["nav.catalog.title|ko-KR"]), false); // 未知狀態 approved_ish
  assert.equal(canPublish(SRC["legal.terms.title"], TR["legal.terms.title|en"]), false); // stale
  assert.equal(canPublish(SRC["nav.catalog.title"], TR["nav.catalog.title|ar"]), false); // draft
  assert.throws(() => publishTranslation(SRC["checkout.dueLabel"], null, TR["checkout.dueLabel|fr"]), /人工審核人/);
  assert.throws(() => publishTranslation(SRC["nav.catalog.title"], null, TR["nav.catalog.title|ko-KR"]), /未知\/缺翻譯狀態/);
  assert.throws(() => publishTranslation(SRC["legal.terms.title"], null, TR["legal.terms.title|en"]), /stale/);
  const cur = TR["nav.catalog.title|en"]; // human published
  assert.throws(() => publishTranslation(SRC["nav.catalog.title"], cur, { value: "x", status: "reviewed", sourceHash: "h-nav-1", authority: "ai", reviewedBy: "rev_9" }), /覆蓋人工/);
});
test("[NEG-F02] 公開/SEO/回退：真加第12語系後不外洩；reviewed 不當公開；自我/循環/無效 dir/未知 key 拒", () => {
  const r2 = addLocale(R, "zz-ZZ", fx.hiddenTestLocale);
  assert.equal(publicSeoLocales(r2).length, 11);           // 第 12 未公開語系不進 SEO
  assert.equal(isPublicLocale(r2, "zz-ZZ"), false);
  assert.throws(() => assertPublicLocale(r2, "zz-ZZ"), /非公開語系/); // 對外提供被拒
  // 自我 fallback
  assert.throws(() => resolveForRuntime(TR, SRC, "nav.catalog.title", "self", { locales: { self: { dir: "ltr", fallback: "self" } } }, {}), /self-fallback/);
  // 循環 fallback
  assert.throws(() => resolveForRuntime(TR, SRC, "nav.catalog.title", "aa", { locales: { aa: { dir: "ltr", fallback: "bb" }, bb: { dir: "ltr", fallback: "aa" } } }, {}), /迴圈/);
  // 無效 dir / 未知 locale / 未知 key
  assert.throws(() => resolveForRuntime(TR, SRC, "nav.catalog.title", "bad", { locales: { bad: { dir: "sideways", fallback: null } } }, {}), /無效 dir/);
  assert.throws(() => resolveForRuntime(TR, SRC, "nav.catalog.title", "nope", R, {}), /未知 locale/);
  assert.throws(() => resolveForRuntime(TR, SRC, "no.such.key", "en", R, {}), /未知 key/);
});
test("[NEG-F03] pack 隔離 fail-closed：未發布/未知 access/scope 不符/匿名讀 admin·member 全拒", () => {
  assert.throws(() => selectPack(fx.packs, "public", "fr", { role: "anonymous" }), /未發布/);       // draft pack
  assert.throws(() => selectPack(fx.packs, "public", "de", { role: "anonymous" }), /未知 access/);  // superuser
  assert.throws(() => selectPack(fx.packs, "public", "ko-KR", { role: "anonymous" }), /scope\/locale 不符/); // scope mismatch
  assert.throws(() => selectPack(fx.packs, "admin", "en", { role: "anonymous" }), /FORBIDDEN/);
  assert.throws(() => selectPack(fx.packs, "admin", "en", { authenticated: true, role: "member" }), /FORBIDDEN/);
  assert.throws(() => selectPack(fx.packs, "member", "en", { role: "anonymous" }), /FORBIDDEN/);
});
test("[NEG-F04] 通知/數值：template 須來自 pack；發出紀錄不可變且記 usedLocale/版本/原值；金額須 Decimal 2 位", () => {
  assert.throws(() => buildSentRecord({ messageId: "m1", template: null, params: {}, rawValues: {} }), /template/);
  const rec = buildSentRecord({
    messageId: "m1", template: TR["notify.paymentReceived|en"].value, templateVersion: fx.packs["member|en"].templateVersion,
    params: { amount: "92000.00", orderId: "ord_001" }, requestedLocale: "en", usedLocale: "en",
    packVersion: fx.packs["member|en"].version, rawValues: { amount: "92000.00", currency: "TWD" }, at: "2026-12-07T00:00:00Z",
  });
  assert.equal(rec.usedLocale, "en");
  assert.equal(rec.packVersion, 1);
  assert.equal(rec.templateVersion, 7);
  assert.equal(rec.rawValues.amount, "92000.00");
  assert.throws(() => { rec.rawValues.amount = "0.00"; }, TypeError); // 凍結：切換偏好不回寫舊單據
  assert.throws(() => formatMoneyRaw("92000", "TWD"), /Decimal/); // 非 2 位拒
  assert.throws(() => formatMoneyRaw("100.0", "TWD"), /Decimal/);
});
test("[NEG-F05] 內容安全：缺必填參數、複數缺參數拒；HTML 一律 escape（escape:false 僅限受控）", () => {
  assert.throws(() => resolveMessage("Due {amount}", {}), /缺必填參數：amount/);
  assert.throws(() => resolveMessage(TR["cart.items.count|en"].value, {}), /複數缺參數/);
  assert.equal(escapeText("<b>&</b>"), "&lt;b&gt;&amp;&lt;/b&gt;");
});

test("[NEG-F04b] 可靠 locale formatter：de=92.000,00、fr 空白分組、大額字串不失精度；rawValue 恆等、非法幣別/金額拒", async () => {
  const { formatMoneyLocale } = await import("./k13-reference.mjs");
  const norm = (s) => s.replace(/[  ‏]/g, " "); // 正規化 NBSP/窄 NBSP/RLM 後比對
  const de = formatMoneyLocale("92000.00", "TWD", "de");
  assert.equal(norm(de.display), "92.000,00 TWD");          // R1 指出的 92.000.00 錯誤已消除
  assert.equal(norm(formatMoneyLocale("92000.00", "TWD", "fr").display), "92 000,00 TWD");
  assert.equal(norm(formatMoneyLocale("92000.00", "TWD", "en").display), "TWD 92,000.00");
  const big = formatMoneyLocale("123456789012345678.99", "TWD", "en");
  assert.equal(norm(big.display), "TWD 123,456,789,012,345,678.99"); // 不經 Number，無浮點失真
  for (const l of ["en", "de", "fr", "ar", "ja-JP"]) assert.equal(formatMoneyLocale("92000.00", "TWD", l).rawValue, "92000.00");
  assert.throws(() => formatMoneyLocale("92000.0", "TWD", "de"), /Decimal/);
  assert.throws(() => formatMoneyLocale("92000.00", "twd", "de"), /ISO 4217/);
});
