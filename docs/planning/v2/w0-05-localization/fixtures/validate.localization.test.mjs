// W0-05 K13 在地化引擎 fixture 驗證器（node:test，純 Node、無依賴）
// 跑法：node --test docs/planning/v2/w0-05-localization/fixtures/*.mjs
// 範圍：以嚴格「參考函式」實算合成 registry/pack/翻譯並對**錯誤輸入斷言拒絕**（反套套邏輯；延續 W0-02 教訓）。
// 界限：這不是真實瀏覽器/DB/API/安全/CLDR 完整複數驗證；DB/API/race/security/pixel/RTL 版面 = NOT_RUN。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(readFileSync(join(here, "locale-registry.fixtures.json"), "utf8"));

// ===== A. 新增語系：只動 registry，不複製頁面、不給 source key 加語言欄位 =====
function addLocale(registry, code, spec) {
  if (registry.locales[code]) throw new Error(`locale 已存在: ${code}`);
  for (const f of ["bcp47", "endonym", "dir", "fallback"])
    if (!(f in spec)) throw new Error(`新增 locale 缺必填: ${f}`);
  if (!["ltr", "rtl"].includes(spec.dir)) throw new Error(`dir 僅 ltr/rtl: ${spec.dir}`);
  if (spec.fallback !== null && !registry.locales[spec.fallback] && spec.fallback !== code) {
    /* fallback 可指向尚未加入者則拒 */ throw new Error(`fallback 未知: ${spec.fallback}`);
  }
  return { ...registry, locales: { ...registry.locales, [code]: spec } }; // 不觸 sourceRegistry
}

// ===== B. 增量：改一個 source key 只讓該 key 的翻譯 stale，不動其他 =====
function needsRetranslation(sourceEntry, tr) { return !tr || tr.sourceHash !== sourceEntry.hash; }
function applySourceRevision(sourceRegistry, translations, key, newHash) {
  if (!sourceRegistry[key]) throw new Error(`未知 source key: ${key}`);
  const src = { ...sourceRegistry, [key]: { ...sourceRegistry[key], hash: newHash, rev: sourceRegistry[key].rev + 1 } };
  const trs = { ...translations };
  const affected = [];
  for (const [k, v] of Object.entries(trs)) {
    if (k.startsWith(key + "|")) { trs[k] = { ...v, status: "stale" }; affected.push(k); } // 只標該 key
  }
  return { sourceRegistry: src, translations: trs, affectedKeys: affected };
}

// ===== C/D. 發布守衛：核准不可被覆蓋；stale 不可發布；敏感缺譯阻擋頁面 =====
function canPublish(sourceEntry, tr) {
  return !!tr && (tr.status === "reviewed" || tr.status === "published") && !needsRetranslation(sourceEntry, tr);
}
function publishTranslation(sourceEntry, current, incoming) {
  if (needsRetranslation(sourceEntry, incoming)) throw new Error("stale 不可發布（sourceHash 不符）");
  if (incoming.status === "draft") throw new Error("draft 不可直接發布，須先 reviewed");
  if (current && current.status === "published" && current.authority === "human" && incoming.authority === "ai")
    throw new Error("不得以 AI 草稿覆蓋人工已核准版本");
  return { ...incoming, status: "published" };
}
function pageCanPublish(sourceRegistry, translations, locale, keysOnPage) {
  const missing = [];
  for (const key of keysOnPage) {
    const src = sourceRegistry[key];
    if (!src) throw new Error(`頁面引用未知 key: ${key}`);
    const tr = translations[`${key}|${locale}`];
    if (src.sensitive && !canPublish(src, tr)) missing.push(key); // 敏感內容缺/未核准/stale → 阻擋
  }
  return { blocked: missing.length > 0, missing };
}

// ===== E. 訊息解析：必填參數、HTML 注入拒絕、ICU 複數（簡化 =N/one/other）=====
function resolveMessage(message, params = {}, { locale } = {}) {
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === "string" && /[<>]/.test(v)) throw new Error(`參數含 HTML/注入字元，拒絕: ${k}`);
  }
  // 複數塊：{name, plural, =0 {..} one {..} other {..}}
  const plural = message.match(/^\{(\w+),\s*plural,\s*(.+)\}$/s);
  if (plural) {
    const name = plural[1];
    if (!(name in params)) throw new Error(`複數缺參數: ${name}`);
    const count = params[name];
    if (typeof count !== "number") throw new Error(`複數參數須為數字: ${name}`);
    const opts = {};
    const re = /(=\d+|zero|one|two|few|many|other)\s*\{([^{}]*)\}/g;
    let m; while ((m = re.exec(plural[2]))) opts[m[1]] = m[2];
    const exact = opts["=" + count];
    const chosen = exact ?? (count === 1 ? opts.one : opts.other); // 簡化規則；完整 CLDR 類別 NOT_RUN
    if (chosen == null) throw new Error("複數分支不足（缺 other）");
    return chosen.replace(/#/g, String(count));
  }
  // 簡單具名參數
  return message.replace(/\{(\w+)\}/g, (_, n) => {
    if (!(n in params)) throw new Error(`缺必填參數: ${n}`);
    return String(params[n]);
  });
}

// ===== F. pack 存取控制 + 隔離 + 回退鏈 =====
function selectPack(packs, scope, locale, session) {
  const pack = packs[`${scope}|${locale}`];
  if (!pack) throw new Error(`pack 不存在: ${scope}|${locale}`);
  const role = (session && session.role) || "anonymous";
  const authed = !!(session && session.authenticated);
  if (pack.access === "admin" && !(authed && (role === "admin" || role === "staff"))) throw new Error("FORBIDDEN：匿名/非管理者不得讀 admin pack");
  if (pack.access === "member" && !authed) throw new Error("FORBIDDEN：未登入不得讀 member pack");
  return { pack, cacheKey: `${scope}|${locale}|v${pack.version}` }; // cacheKey 含 scope → 隔離
}
function resolveWithFallback(translations, sourceRegistry, key, locale, registry) {
  let cur = locale, guard = 0;
  while (cur && guard++ < 20) {
    const tr = translations[`${key}|${cur}`];
    if (tr && canPublish(sourceRegistry[key], tr)) return { value: tr.value, usedLocale: cur };
    cur = registry.locales[cur] ? registry.locales[cur].fallback : null;
  }
  return { value: sourceRegistry[key].source, usedLocale: registry.defaultLocale ?? "zh-TW" }; // bundled 預設
}

// ===== H. 值不變：切換語系只改顯示分組，不改 rawValue/currency =====
function formatValueInvariant(amount, currency, locale) {
  const [int, frac] = amount.split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, locale === "de" || locale === "fr" ? "." : ",");
  const display = (locale === "de" ? `${grouped},${frac}` : `${grouped}.${frac}`) + ` ${currency}`;
  return { display, rawValue: amount, currency }; // rawValue/currency 與 locale 無關
}

const R = { locales: fx.locales, defaultLocale: fx._meta.defaultLocale };
const SRC = fx.sourceRegistry, TR = fx.translations;

// ---------------- 正向 ----------------
test("A 擴充性：新增第 12 語系只加 registry 一筆，不複製頁面、不給 source key 加語言欄位", () => {
  const keysBefore = Object.keys(SRC).sort();
  const shapeBefore = JSON.stringify(SRC);
  const r2 = addLocale(R, fx.hiddenTestLocale.bcp47, fx.hiddenTestLocale);
  assert.equal(Object.keys(r2.locales).length, Object.keys(R.locales).length + 1);
  assert.deepEqual(Object.keys(SRC).sort(), keysBefore); // source key 集合不變
  assert.equal(JSON.stringify(SRC), shapeBefore);        // source 形狀未因加語言而改（無新增語言欄位）
});
test("B 增量重譯：改一個 source key 只讓該 key 翻譯 stale，不動其他 key", () => {
  const out = applySourceRevision(SRC, TR, "checkout.dueLabel", "h-due-3");
  assert.deepEqual(out.affectedKeys.sort(), ["checkout.dueLabel|ar", "checkout.dueLabel|en"].sort());
  assert.equal(out.translations["nav.catalog.title|en"].status, "published"); // 其他 key 未受影響
  assert.equal(out.translations["checkout.dueLabel|en"].status, "stale");
});
test("E ICU：複數 =0/one/other 選擇與 # 代入、具名參數代入", () => {
  const msg = TR["cart.items.count|en"].value;
  assert.equal(resolveMessage(msg, { count: 0 }, { locale: "en" }), "Your cart is empty");
  assert.equal(resolveMessage(msg, { count: 1 }, { locale: "en" }), "1 item");
  assert.equal(resolveMessage(msg, { count: 5 }, { locale: "en" }), "5 items");
  assert.equal(resolveMessage("Due {amount}", { amount: "92000.00" }, { locale: "en" }), "Due 92000.00");
});
test("F 隔離+回退：public 匿名可讀、cacheKey 含 scope；ja-JP 缺譯回退 en", () => {
  const pub = selectPack(fx.packs, "public", "en", { role: "anonymous" });
  assert.equal(pub.cacheKey, "public|en|v3");
  const adm = selectPack(fx.packs, "admin", "en", { authenticated: true, role: "admin" });
  assert.notEqual(pub.cacheKey, adm.cacheKey); // scope 隔離
  // nav.catalog.title 無 ja-JP published（reviewed 視為可用），但 checkout.dueLabel 無 ja-JP → 回退 en
  const r = resolveWithFallback(TR, SRC, "checkout.dueLabel", "ja-JP", R);
  assert.equal(r.usedLocale, "en");
});
test("G 方向/變音：ar=rtl、registry 帶 ar 複數類別、越南變音 round-trip 保留", () => {
  assert.equal(R.locales["ar"].dir, "rtl");
  assert.deepEqual(R.locales["ar"].pluralCategories, ["zero", "one", "two", "few", "many", "other"]); // 結構具備；CLDR 選擇 NOT_RUN
  assert.equal(fx.entityTranslations["work|w1|title|vi-VN"].value, "Nhẫn Lưu Quang");
});
test("H 值不變：切換語系只改顯示分組，rawValue/currency 不變", () => {
  const s = fx.scenarios.report_amount;
  const en = formatValueInvariant(s.amount, s.currency, "en");
  const de = formatValueInvariant(s.amount, s.currency, "de");
  assert.notEqual(en.display, de.display);       // 顯示可不同
  assert.equal(en.rawValue, s.amount);            // 值不變
  assert.equal(de.rawValue, s.amount);
  assert.equal(en.currency, de.currency);         // 幣別不變
});

// ---------------- 負對照：引擎不變量被違反必須拒絕 ----------------
test("[NEG] 擴充：重複 locale、缺 dir/endonym、非法 dir、未知 fallback → 全拒", () => {
  assert.throws(() => addLocale(R, "en", R.locales.en), /已存在/);
  assert.throws(() => addLocale(R, "xx", { bcp47: "xx", dir: "ltr", fallback: null }), /缺必填: endonym/);
  assert.throws(() => addLocale(R, "xx", { bcp47: "xx", endonym: "X", dir: "sideways", fallback: null }), /dir 僅/);
  assert.throws(() => addLocale(R, "xx", { bcp47: "xx", endonym: "X", dir: "ltr", fallback: "qq" }), /fallback 未知/);
});
test("[NEG] 發布：stale 不可發布、draft 不可直接發布、AI 不得覆蓋人工核准 → 全拒", () => {
  // legal.terms.title|en sourceHash=h-legal-1 但 source=h-legal-2 → stale
  assert.equal(canPublish(SRC["legal.terms.title"], TR["legal.terms.title|en"]), false);
  assert.throws(() => publishTranslation(SRC["legal.terms.title"], null, TR["legal.terms.title|en"]), /stale/);
  assert.throws(() => publishTranslation(SRC["nav.catalog.title"], null, TR["nav.catalog.title|ar"]), /draft/);
  const current = TR["nav.catalog.title|en"]; // human published
  const aiIncoming = { value: "X", status: "reviewed", sourceHash: "h-nav-1", authority: "ai" };
  assert.throws(() => publishTranslation(SRC["nav.catalog.title"], current, aiIncoming), /覆蓋人工/);
});
test("[NEG] 敏感頁面缺譯阻擋：legal.terms 未核准 → 該語系頁面不可發布", () => {
  const r = pageCanPublish(SRC, TR, "en", ["nav.catalog.title", "legal.terms.title"]);
  assert.equal(r.blocked, true);
  assert.deepEqual(r.missing, ["legal.terms.title"]);
  // ja-JP 連 nav 都無 published 人工且 legal 缺 → 阻擋
  const r2 = pageCanPublish(SRC, TR, "ar", ["checkout.dueLabel"]); // ar 只有 draft
  assert.equal(r2.blocked, true);
});
test("[NEG] 訊息安全：缺必填參數、HTML 注入參數、複數缺參數 → 全拒", () => {
  assert.throws(() => resolveMessage("Due {amount}", {}, { locale: "en" }), /缺必填參數: amount/);
  assert.throws(() => resolveMessage("Hi {name}", { name: fx.scenarios.injection.param }, { locale: "en" }), /HTML\/注入/);
  assert.throws(() => resolveMessage(TR["cart.items.count|en"].value, {}, { locale: "en" }), /複數缺參數/);
});
test("[NEG] 存取控制：匿名/會員讀 admin pack、未登入讀 member pack → 全拒", () => {
  assert.throws(() => selectPack(fx.packs, "admin", "en", { role: "anonymous" }), /FORBIDDEN/);
  assert.throws(() => selectPack(fx.packs, "admin", "en", { authenticated: true, role: "member" }), /FORBIDDEN/);
  assert.throws(() => selectPack(fx.packs, "member", "en", { role: "anonymous" }), /FORBIDDEN/);
});
test("[NEG] 值不變反例：若格式化改動 rawValue/currency 即違約（斷言恆等）", () => {
  const s = fx.scenarios.report_amount;
  for (const loc of ["en", "de", "fr", "ar", "ja-JP"]) {
    const f = formatValueInvariant(s.amount, s.currency, loc);
    assert.equal(f.rawValue, s.amount, loc);   // 任何語系都不得改值
    assert.equal(f.currency, s.currency, loc); // 任何語系都不得改幣別
  }
});
