// W0-05 K13 在地化引擎 fixture 驗證器（node:test，純 Node、無依賴）
// 跑法：node --test docs/planning/v2/w0-05-localization/fixtures/*.mjs
// 原則：共用 lib/k13-reference.mjs（防 consumer/reference 分歧），對錯誤輸入斷言拒絕（反套套邏輯）。
// 界限：非真實瀏覽器/DB/API/安全/CLDR 驗證；真 ACL/RBAC/CAS/CDN/atomic switch/SSR/RTL 像素 = NOT_RUN（轉 H）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  canPublish, publishTranslation, pageCanPublish, addLocale, applySourceRevision, isTrustedReviewer,
  isPublicLocale, publicSeoLocales, assertPublicLocale, resolveForRuntime, selectPack,
  resolveMessage, escapeText, formatMoneyRaw, formatMoneyLocale, buildSentRecord,
} from "./lib/k13-reference.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(readFileSync(join(here, "locale-registry.fixtures.json"), "utf8"));
const R = { locales: fx.locales, defaultLocale: fx._meta.defaultLocale };
const R12 = addLocale(R, "zz-ZZ", fx.hiddenTestLocale);           // 真加入第 12 未公開語系
const SRC = fx.sourceRegistry, TR = fx.translations, REV = fx.reviewers, PK = fx.packs;
const norm = (s) => s.replace(/[  ‏]/g, " ");     // 正規化 NBSP/窄 NBSP/RLM

// ========================= 正向 A–H =========================
test("A 擴充性：加第 12 語系只增 registry 一筆，不複製頁面、不給 source key 加語言欄位", () => {
  const shapeBefore = JSON.stringify(SRC);
  assert.equal(Object.keys(R12.locales).length, Object.keys(R.locales).length + 1);
  assert.equal(JSON.stringify(SRC), shapeBefore);
});
test("B 增量重譯：改一個 source key 只讓該 key 翻譯 stale，不動其他 key", () => {
  const out = applySourceRevision(SRC, TR, "checkout.dueLabel", "h-due-3");
  assert.deepEqual(out.affectedKeys.sort(), ["checkout.dueLabel|ar", "checkout.dueLabel|en", "checkout.dueLabel|fr"]);
  assert.equal(out.translations["nav.catalog.title|en"].status, "published");
  assert.equal(out.translations["checkout.dueLabel|en"].status, "stale");
  assert.equal(out.sourceRegistry["checkout.dueLabel"].rev, SRC["checkout.dueLabel"].rev + 1);
});
test("C 核准保護：可信人工 reviewed 可發布為新版本，舊版本保留不可變", () => {
  assert.equal(canPublish(SRC["nav.catalog.title"], TR["nav.catalog.title|ja-JP"], REV), true);
  const out = publishTranslation(SRC["nav.catalog.title"], null, TR["nav.catalog.title|ja-JP"], REV);
  assert.equal(out.published.status, "published");
  assert.equal(out.published.version, 1);
  assert.ok(Object.isFrozen(out.published));
});
test("D 過期阻擋：stale 不可發布；敏感缺核准頁面阻擋發布", () => {
  assert.equal(canPublish(SRC["legal.terms.title"], TR["legal.terms.title|en"], REV), false);
  const r = pageCanPublish(R, SRC, TR, "en", ["nav.catalog.title", "legal.terms.title"], REV);
  assert.deepEqual(r, { blocked: true, missing: ["legal.terms.title"] });
});
test("E 安全/ICU：複數 =0/one/other 正確；參數與模板靜態 HTML 皆 escape", () => {
  const msg = TR["cart.items.count|en"].value;
  assert.equal(resolveMessage(msg, { count: 0 }), "Your cart is empty");
  assert.equal(resolveMessage(msg, { count: 1 }), "1 item");
  assert.equal(resolveMessage(msg, { count: 5 }), "5 items");
  const out = resolveMessage("Hi {name}", { name: fx.scenarios.injection.param });
  assert.ok(!out.includes("<script>") && out.includes("&lt;script&gt;"));
  assert.equal(resolveMessage(SRC["promo.rich"].source, { name: "A" }), "&lt;b&gt;限定&lt;/b&gt; A"); // 模板本身 HTML 不原樣輸出
});
test("F 隔離/回退：public 匿名可讀、cacheKey 含權限/版本/hash；reviewed 不進公開 runtime", () => {
  const pub = selectPack(PK, "public", "en", { role: "anonymous" }, R);
  assert.equal(pub.cacheKey, "anonymous|public|en|v3|pk-pub-en-3");
  assert.equal(pub.private, false);
  const adm = selectPack(PK, "admin", "en", { authenticated: true, role: "admin" }, R);
  assert.equal(adm.private, true);
  const run = resolveForRuntime(TR, SRC, "nav.catalog.title", "ja-JP", R, { mode: "public", reviewers: REV });
  assert.equal(run.usedLocale, "en");          // ja-JP 僅 reviewed → 公開退 en
  assert.equal(run.mixedLanguage, true);
  const prev = resolveForRuntime(TR, SRC, "nav.catalog.title", "ja-JP", R, { mode: "preview", reviewers: REV });
  assert.equal(prev.usedLocale, "ja-JP");
});
test("G 方向/變音：ar=rtl 且帶完整複數類別（結構）；回退結果帶實際 dir；越南變音保留", () => {
  assert.equal(R.locales["ar"].dir, "rtl");
  assert.deepEqual(R.locales["ar"].pluralCategories, ["zero", "one", "two", "few", "many", "other"]); // CLDR 選擇 NOT_RUN
  const r = resolveForRuntime(TR, SRC, "nav.catalog.title", "ar", R, { reviewers: REV });
  assert.equal(r.usedLocale, "en");
  assert.equal(r.dir, "ltr");                   // lang/dir 由實際內容決定，非請求語系
  assert.equal(fx.entityTranslations["work|w1|title|vi-VN"].value, "Nhẫn Lưu Quang");
});
test("H 值不變：可靠 formatter 依語系顯示，rawValue/currency 恆等；大額不失精度", () => {
  assert.equal(norm(formatMoneyLocale("92000.00", "TWD", "de").display), "92.000,00 TWD");
  assert.equal(norm(formatMoneyLocale("92000.00", "TWD", "fr").display), "92 000,00 TWD");
  assert.equal(norm(formatMoneyLocale("92000.00", "TWD", "en").display), "TWD 92,000.00");
  assert.equal(norm(formatMoneyLocale("123456789012345678.99", "TWD", "en").display), "TWD 123,456,789,012,345,678.99");
  for (const l of ["en", "de", "fr", "ar", "ja-JP"]) {
    const f = formatMoneyLocale("92000.00", "TWD", l);
    assert.equal(f.rawValue, "92000.00"); assert.equal(f.currency, "TWD");
  }
  assert.equal(formatMoneyRaw("92000.00", "TWD").cldr, "NOT_RUN");
});

// ========================= 負對照（R1 + R1 定向複核反例）=========================
test("[NEG-F01] 發布/核准：同 hash 的 stale、AI 身分審核人、停用審核人、未知狀態、draft 全拒", () => {
  // R1 複核反例 1：stale 狀態但 hash 為最新
  assert.equal(canPublish(SRC["cart.items.count"], TR["cart.items.count|ja-JP"], REV), false);
  assert.throws(() => publishTranslation(SRC["cart.items.count"], null, TR["cart.items.count|ja-JP"], REV), /只允許 reviewed→published/);
  // R1 複核反例 2：reviewedBy 填 AI 身分字串
  assert.equal(isTrustedReviewer(REV, "ai:gpt-draft"), false);
  assert.equal(canPublish(SRC["nav.catalog.title"], TR["nav.catalog.title|zh-CN"], REV), false);
  assert.throws(() => publishTranslation(SRC["nav.catalog.title"], null, TR["nav.catalog.title|zh-CN"], REV), /可信人工審核人/);
  assert.equal(canPublish(SRC["nav.catalog.title"], TR["nav.catalog.title|de"], REV), false); // 停用審核人
  assert.equal(canPublish(SRC["checkout.dueLabel"], TR["checkout.dueLabel|fr"], REV), false); // AI 自標 reviewed、無審核人
  assert.equal(canPublish(SRC["nav.catalog.title"], TR["nav.catalog.title|ko-KR"], REV), false); // 未知狀態
  assert.throws(() => publishTranslation(SRC["nav.catalog.title"], null, TR["nav.catalog.title|ko-KR"], REV), /未知\/缺翻譯狀態/);
  assert.throws(() => publishTranslation(SRC["nav.catalog.title"], null, TR["nav.catalog.title|ar"], REV), /只允許 reviewed→published/); // draft
  assert.throws(() => publishTranslation(SRC["nav.catalog.title"], null, TR["nav.catalog.title|en"], REV), /只允許 reviewed→published/); // 已 published 不可重複轉移
  assert.throws(() => publishTranslation(SRC["legal.terms.title"], null, { ...TR["legal.terms.title|en"], status: "reviewed" }, REV), /stale/);
  const cur = TR["nav.catalog.title|en"];
  assert.throws(() => publishTranslation(SRC["nav.catalog.title"], cur, { value: "x", status: "reviewed", sourceHash: "h-nav-1", authority: "ai", reviewedBy: "rev_1" }, REV), /覆蓋人工/);
  assert.throws(() => canPublish(SRC["nav.catalog.title"], TR["nav.catalog.title|en"], undefined), /名冊/); // 無名冊 fail closed
});
test("[NEG-F02] 公開/SEO/回退：第 12 未公開語系直接讀取/頁面發布拒；自我/循環/無效 dir/未知 locale·key/mode 拒", () => {
  assert.equal(publicSeoLocales(R12).length, 11);
  assert.equal(isPublicLocale(R12, "zz-ZZ"), false);
  assert.throws(() => assertPublicLocale(R12, "zz-ZZ"), /非公開語系/);
  // R1 複核反例 3：直接讀取未公開語系不得回傳任何內容（含中文回退）
  assert.throws(() => resolveForRuntime(TR, SRC, "nav.catalog.title", "zz-ZZ", R12, { reviewers: REV }), /非公開語系/);
  assert.equal(resolveForRuntime(TR, SRC, "nav.catalog.title", "zz-ZZ", R12, { mode: "preview", reviewers: REV }).usedLocale, "zz-ZZ"); // 僅內部預覽
  assert.throws(() => pageCanPublish(R12, SRC, TR, "zz-ZZ", ["nav.catalog.title"], REV), /非公開語系/);
  const loop = { locales: { aa: { dir: "ltr", fallback: "bb", enabled: true, approved: true }, bb: { dir: "ltr", fallback: "aa", enabled: true, approved: true } } };
  assert.throws(() => resolveForRuntime(TR, SRC, "nav.catalog.title", "aa", loop, { reviewers: REV }), /迴圈/);
  const self = { locales: { s: { dir: "ltr", fallback: "s", enabled: true, approved: true } } };
  assert.throws(() => resolveForRuntime(TR, SRC, "nav.catalog.title", "s", self, { reviewers: REV }), /self-fallback/);
  const bad = { locales: { b: { dir: "sideways", fallback: null, enabled: true, approved: true } } };
  assert.throws(() => resolveForRuntime(TR, SRC, "nav.catalog.title", "b", bad, { reviewers: REV }), /無效 dir/);
  assert.throws(() => resolveForRuntime(TR, SRC, "nav.catalog.title", "nope", R, { reviewers: REV }), /未知 locale/);
  assert.throws(() => resolveForRuntime(TR, SRC, "no.such.key", "en", R, { reviewers: REV }), /未知 key/);
  assert.throws(() => resolveForRuntime(TR, SRC, "nav.catalog.title", "en", R, { mode: "debug", reviewers: REV }), /未知 mode/);
  assert.throws(() => addLocale(R, "xx", { bcp47: "xx", endonym: "X", dir: "ltr", fallback: "xx" }), /指向自己/);
});
test("[NEG-F03] pack 隔離 fail-closed：權限降級、字串 authenticated、未公開語系、未發布、未知 access/scope、scope 不符全拒", () => {
  // R1 複核反例 4：admin pack 誤標 anonymous
  assert.throws(() => selectPack(PK, "admin", "ja-JP", { role: "anonymous" }, R), /權限降級/);
  // R1 複核反例 5：authenticated 傳字串 "false"
  assert.throws(() => selectPack(PK, "member", "en", { authenticated: "false" }, R), /FORBIDDEN/);
  assert.throws(() => selectPack(PK, "admin", "en", { authenticated: "true", role: "admin" }, R), /FORBIDDEN/);
  assert.throws(() => selectPack(PK, "admin", "en", { authenticated: 1, role: "admin" }, R), /FORBIDDEN/);
  // 未公開語系 public pack 不外流；admin 可預覽
  assert.throws(() => selectPack(PK, "public", "zz-ZZ", { role: "anonymous" }, R12), /非公開語系/);
  assert.equal(selectPack(PK, "admin", "zz-ZZ", { authenticated: true, role: "admin" }, R12).private, true);
  assert.throws(() => selectPack(PK, "public", "fr", { role: "anonymous" }, R), /未發布/);
  assert.throws(() => selectPack(PK, "public", "de", { role: "anonymous" }, R), /未知 access/);
  assert.throws(() => selectPack(PK, "public", "ko-KR", { role: "anonymous" }, R), /scope\/locale 不符/);
  assert.throws(() => selectPack(PK, "root", "en", { role: "anonymous" }, R), /未知 scope/);
  assert.throws(() => selectPack(PK, "public", "en", { role: "anonymous" }), /缺 locale registry/);
  assert.throws(() => selectPack(PK, "admin", "en", { role: "anonymous" }, R), /FORBIDDEN/);
  assert.throws(() => selectPack(PK, "admin", "en", { authenticated: true, role: "member" }, R), /FORBIDDEN/);
  assert.throws(() => selectPack(PK, "member", "en", { role: "anonymous" }, R), /FORBIDDEN/);
});
test("[NEG-F04] 通知：版本由 pack+templateKey 推導；缺 id/時間/locale、未發布 pack、公開 pack、無可信 template 全拒；紀錄凍結", () => {
  const base = { messageId: "ntf_1", at: "2026-12-07T00:00:00Z", pack: PK["member|en"], templateKey: "notify.paymentReceived",
    sourceRegistry: SRC, translations: TR, reviewers: REV, params: { amount: "92,000.00 TWD", orderId: "ord_001" },
    requestedLocale: "de", rawValues: { amount: "92000.00", currency: "TWD" } };
  const rec = buildSentRecord(base);
  assert.equal(rec.usedLocale, "en"); assert.equal(rec.requestedLocale, "de");
  assert.equal(rec.packVersion, 1); assert.equal(rec.packHash, "pk-mem-en-1");
  assert.equal(rec.templateSourceRev, 1); assert.equal(rec.templateSourceHash, "h-notify-1");
  assert.throws(() => { rec.rawValues.amount = "0.00"; }, TypeError);
  // R1 複核反例 6：通知缺識別碼及版本資料
  assert.throws(() => buildSentRecord({ ...base, messageId: undefined }), /messageId/);
  assert.throws(() => buildSentRecord({ ...base, at: "not-a-date" }), /時間/);
  assert.throws(() => buildSentRecord({ ...base, requestedLocale: "" }), /requestedLocale/);
  assert.throws(() => buildSentRecord({ ...base, pack: { ...PK["member|en"], hash: undefined } }), /版本證據/);
  assert.throws(() => buildSentRecord({ ...base, pack: PK["public|en"] }), /私有 pack/);
  assert.throws(() => buildSentRecord({ ...base, templateKey: "checkout.dueLabel", pack: { ...PK["member|en"], locale: "ar" } }), /無已發布可信版本/);
  assert.throws(() => formatMoneyLocale("92000.0", "TWD", "de"), /Decimal/);
  assert.throws(() => formatMoneyLocale("92000.00", "twd", "de"), /ISO 4217/);
});
test("[NEG-F05] 內容安全：缺參數、複數缺/非整數參數、非字串數字參數、非字串模板全拒", () => {
  assert.throws(() => resolveMessage("Due {amount}", {}), /缺必填參數：amount/);
  assert.throws(() => resolveMessage(TR["cart.items.count|en"].value, {}), /複數缺參數/);
  assert.throws(() => resolveMessage(TR["cart.items.count|en"].value, { count: 1.5 }), /非負整數/);
  assert.throws(() => resolveMessage("Hi {name}", { name: { toString: () => "<x>" } }), /參數型別/);
  assert.throws(() => resolveMessage(null, {}), /模板須為字串/);
  assert.equal(escapeText(`<b a="1">&'</b>`), "&lt;b a=&quot;1&quot;&gt;&amp;&#39;&lt;/b&gt;");
});
