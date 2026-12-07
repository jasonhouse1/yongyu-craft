// K13 S1 正式 runtime 測試（node:test；Node 24 原生 TS；零新依賴）
// 跑法：node --import ./tests/i18n/register.mjs --test tests/i18n/runtime.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LOCALE_REGISTRY, addLocale, validateRegistry, isPublicLocale, publicLocales } from "../../lib/i18n/registry";
import { verifyPack, contentHash, canonicalJson, type PackManifest } from "../../lib/i18n/manifest";
import { selectPack } from "../../lib/i18n/access";
import { formatText, formatHtml } from "../../lib/i18n/message";
import { createTranslator, pageCanPublish } from "../../lib/i18n/translator";
import { formatMoney } from "../../lib/i18n/format";
import { PACK_MANIFESTS, REVIEWERS, SENSITIVE_KEYS } from "../../lib/i18n/packs";

const zh = JSON.parse(readFileSync(new URL("../../messages/zh.json", import.meta.url), "utf8"));
const en = JSON.parse(readFileSync(new URL("../../messages/en.json", import.meta.url), "utf8"));
const R = LOCALE_REGISTRY;
const ctx = { registry: R, reviewers: { alice: { kind: "human", active: true }, bot: { kind: "ai", active: true }, bob: { kind: "human", active: false } } } as const;

async function manifestFor(locale: string, messages: object, over: Partial<PackManifest> = {}): Promise<PackManifest> {
  const h = await contentHash(messages as never);
  return { schema: 1, locale, scope: "public", namespace: "site", revision: 1, contentHash: h, status: "published", access: "anonymous",
    approval: { kind: "human", reviewerId: "alice", at: "2026-12-07T00:00:00Z", revision: 1, contentHash: h }, ...over };
}

// ---- registry ----
test("registry：11 語系、結構有效、只有 zh-TW 公開", () => {
  validateRegistry(R);
  assert.equal(R.order.length, 11);
  assert.deepEqual(publicLocales(R).map((l) => l.code), ["zh-TW"]);
  for (const c of ["en", "zh-CN", "ja-JP", "ar", "vi-VN"]) assert.equal(isPublicLocale(R, c), false, c);
  assert.equal(R.locales.ar.dir, "rtl");
  assert.equal(isPublicLocale(R, "__proto__"), false);
  assert.equal(isPublicLocale(R, undefined), false);
});

test("registry：第 12 語系只能經 addLocale 加入，且預設未公開、不動正式 registry", () => {
  const r12 = addLocale(R, { code: "th-TH", bcp47: "th-TH", endonym: "ไทย", dir: "ltr", fallback: "en" });
  assert.equal(r12.order.length, 12);
  assert.equal(isPublicLocale(r12, "th-TH"), false);
  assert.equal(R.order.length, 11);
  assert.throws(() => addLocale(R, { code: "en", bcp47: "en", endonym: "x", dir: "ltr", fallback: null }), /已存在/);
  assert.throws(() => addLocale(R, { code: "xx", bcp47: "xx", endonym: "x", dir: "ltr", fallback: "nope" }), /fallback 未知/);
  assert.throws(() => addLocale(R, { code: "yy", bcp47: "yy", endonym: "x", dir: "ltr", fallback: "yy" }), /迴圈/);
});

// ---- manifest / 核准證據 ----
test("manifest：本地 zh-TW pack 雜湊與核准證據有效；en 為 draft 不可載入", async () => {
  const p = await verifyPack(PACK_MANIFESTS["public|zh-TW"], zh, { registry: R, reviewers: REVIEWERS });
  assert.ok(Object.isFrozen(p.messages) && Object.isFrozen(p.manifest));
  await assert.rejects(verifyPack(PACK_MANIFESTS["public|en"], en, { registry: R, reviewers: REVIEWERS }), /未發布/);
});

test("manifest：內容一改（即使一字）雜湊不符即拒", async () => {
  const tampered = structuredClone(zh); tampered.nav.works = "作品X";
  await assert.rejects(verifyPack(PACK_MANIFESTS["public|zh-TW"], tampered, { registry: R, reviewers: REVIEWERS }), /雜湊不符/);
});

test("manifest：canonical 雜湊與 key 順序無關", async () => {
  assert.equal(canonicalJson({ b: "1", a: { d: "2", c: "3" } }), canonicalJson({ a: { c: "3", d: "2" }, b: "1" }));
  assert.equal(await contentHash({ a: "1", b: "2" }), await contentHash({ b: "2", a: "1" }));
});

test("manifest：核准證據須綁定同 revision/hash、可信人類；AI/停用/未知/baseline 冒用皆拒", async () => {
  const m = await manifestFor("en", en);
  await verifyPack(m, en, ctx);
  await assert.rejects(verifyPack({ ...m, revision: 2 }, en, ctx), /未綁定/);
  await assert.rejects(verifyPack({ ...m, approval: { ...m.approval!, reviewerId: "bot" } }, en, ctx), /可信人工/);
  await assert.rejects(verifyPack({ ...m, approval: { ...m.approval!, reviewerId: "bob" } }, en, ctx), /可信人工/);
  await assert.rejects(verifyPack({ ...m, approval: { ...m.approval!, reviewerId: "ghost" } }, en, ctx), /可信人工/);
  await assert.rejects(verifyPack({ ...m, approval: { ...m.approval!, kind: "baseline" } }, en, ctx), /baseline/);
  await assert.rejects(verifyPack({ ...m, approval: undefined }, en, ctx), /缺核准/);
  await assert.rejects(verifyPack({ ...m, access: "admin" }, en, ctx), /access 與 scope/);
  await assert.rejects(verifyPack({ ...m, locale: "xx" }, en, ctx), /未知 locale/);
  await assert.rejects(verifyPack(m, { nav: ["arr"] }, ctx), /物件|雜湊/);
});

// ---- 存取控制 ----
test("access：admin/member pack fail closed；未公開語系 public pack 不外流；cacheKey 分 scope", async () => {
  const zhPack = await verifyPack(PACK_MANIFESTS["public|zh-TW"], zh, { registry: R, reviewers: REVIEWERS });
  const adm = { b: "x" };
  const admPack = await verifyPack(await manifestFor("zh-TW", adm, { scope: "admin", access: "admin" }), adm, ctx);
  const packs = { "public|zh-TW": zhPack, "admin|zh-TW": admPack };
  const sel = selectPack(packs, "public", "zh-TW", null, R);
  assert.equal(sel.private, false);
  assert.match(sel.cacheKey, /^anonymous\|public\|zh-TW\|r1\|sha256-/);
  assert.throws(() => selectPack(packs, "admin", "zh-TW", null, R), /FORBIDDEN/);
  assert.throws(() => selectPack(packs, "admin", "zh-TW", { authenticated: "true" as never, role: "admin" }, R), /FORBIDDEN/);
  assert.throws(() => selectPack(packs, "admin", "zh-TW", { authenticated: true, role: "member" }, R), /FORBIDDEN/);
  assert.equal(selectPack(packs, "admin", "zh-TW", { authenticated: true, role: "admin" }, R).private, true);
  assert.throws(() => selectPack(packs, "public", "en", null, R), /非公開/);
  assert.throws(() => selectPack(packs, "public", "ja-JP", null, R), /非公開/);
  assert.throws(() => selectPack(packs, "bogus" as never, "zh-TW", null, R), /未知 scope/);
});

// ---- 訊息格式 ----
test("message：具名參數、缺參數拋錯、純文字與 HTML sink escape", () => {
  assert.equal(formatText("共 {n} 件：{name}", { n: 3, name: "戒指" }), "共 3 件：戒指");
  assert.throws(() => formatText("{name}", {}), /缺必填參數/);
  assert.throws(() => formatText("{name}", { name: {} as never }), /型別/);
  assert.equal(formatText("<b>{x}</b>", { x: "<i>" }), "<b><i></b>"); // React 文字節點自行 escape
  assert.equal(formatHtml("<b>{x}</b>", { x: "<i>&" }), "&lt;b&gt;&lt;i&gt;&amp;&lt;/b&gt;");
});

test("message：複數走 Intl.PluralRules（ar 有 few/many；精確 =0 優先）", () => {
  const t = "{n, plural, =0 {無} one {# 件} few {# 少} many {# 多} other {# 件以上}}";
  assert.equal(formatText(t, { n: 0 }, "ar"), "無");
  assert.equal(formatText(t, { n: 3 }, "ar"), "3 少");
  assert.equal(formatText(t, { n: 11 }, "ar"), "11 多");
  assert.equal(formatText(t, { n: 1 }, "en"), "1 件");
  assert.equal(formatText(t, { n: 5 }, "zh-TW"), "5 件以上");
  assert.throws(() => formatText("{n, plural, one {x}}", { n: 2 }), /other/);
  assert.throws(() => formatText(t, { n: -1 }), /非負整數/);
});

// ---- translator ----
test("translator：public 只允許公開語系；回退鏈略過未公開語系並標記 mixedLanguage", async () => {
  const zhPack = await verifyPack(PACK_MANIFESTS["public|zh-TW"], zh, { registry: R, reviewers: REVIEWERS });
  const tr = createTranslator({ registry: R, packs: { "zh-TW": zhPack }, locale: "zh-TW" });
  assert.equal(tr.t("nav.works"), "作品");
  assert.equal(tr.resolve("inquiry.submit").fallback, false);
  assert.throws(() => createTranslator({ registry: R, packs: { "zh-TW": zhPack }, locale: "en" }), /非公開/);
  assert.throws(() => tr.t("nav.nope" as never), /未知 key/);
  // preview（內部）可看 en 草稿 pack；缺 key 回退到 zh-TW 並標記
  const enPack = await verifyPack(await manifestFor("en", en), en, ctx);
  const pv = createTranslator({ registry: R, packs: { "zh-TW": zhPack, en: enPack }, locale: "en", mode: "preview" });
  assert.equal(pv.t("nav.works"), en.nav.works);
  const r = pv.resolve("works.pageTitle");
  assert.deepEqual([r.usedLocale, r.mixedLanguage], ["zh-TW", true]);
  // ar 走 en→zh-TW；dir 依實際使用語系
  const ar = createTranslator({ registry: R, packs: { "zh-TW": zhPack, en: enPack }, locale: "ar", mode: "preview" });
  assert.equal(ar.dir, "rtl");
  assert.equal(ar.resolve("nav.works").dir, "ltr");
});

test("translator：敏感 key 缺譯阻擋頁面發布；未公開語系直接拒", async () => {
  const zhPack = await verifyPack(PACK_MANIFESTS["public|zh-TW"], zh, { registry: R, reviewers: REVIEWERS });
  const ok = pageCanPublish(R, { "zh-TW": zhPack }, "zh-TW", ["inquiry.submit", "nav.works"], SENSITIVE_KEYS);
  assert.equal(ok.blocked, false);
  // 模擬 en 已公開但缺 inquiry.submit 譯文
  const pubEn = { ...R, locales: { ...R.locales, en: { ...R.locales.en, publication: "public" as const } } };
  const enLite = { nav: en.nav };
  const enPack = await verifyPack(await manifestFor("en", enLite), enLite, { ...ctx, registry: pubEn });
  const res = pageCanPublish(pubEn, { "zh-TW": zhPack, en: enPack }, "en", ["inquiry.submit", "nav.works"], SENSITIVE_KEYS);
  assert.deepEqual(res, { blocked: true, missing: ["inquiry.submit"] });
  assert.throws(() => pageCanPublish(R, { "zh-TW": zhPack }, "en", ["nav.works"], SENSITIVE_KEYS), /非公開/);
});

// ---- 數值 ----
test("format：金額走 Intl，原始值/幣別不變；大額不失精度；拒非 Decimal 字串", () => {
  const big = "12345678901234567";
  const m = formatMoney(big, "TWD", "zh-TW");
  assert.equal(m.rawValue, big);
  assert.match(m.display.replace(/[^\d]/g, ""), /12345678901234567/);
  assert.equal(formatMoney("1500", "TWD", "en").currency, "TWD");
  assert.throws(() => formatMoney(1500 as never, "TWD", "en"), /Decimal/);
  assert.throws(() => formatMoney("1500", "twd", "en"), /ISO 4217/);
  // 越南語變音字串原樣保留
  assert.equal(formatText("{s}", { s: "Tiếng Việt" }), "Tiếng Việt");
});
