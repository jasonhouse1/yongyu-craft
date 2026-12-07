// K13 S1 正式 runtime 測試（node:test；零新依賴）— 含 #64 R01–R04 負例
// 跑法（apps/frontend）：node --import ./tests/i18n/register.mjs --test tests/i18n/*.test.ts
//   或用專案既有 tsx：node --conditions=react-server --import tsx --test tests/i18n/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LOCALE_REGISTRY, addLocale, validateRegistry, isPublicLocale, publicLocales, type LocaleRegistry } from "../../lib/i18n/registry";
import { verifyPack, contentHash, canonicalJson, isVerifiedPack, type PackManifest, type PublicationRecord, type TrustContext, type Scope } from "../../lib/i18n/manifest";
import { selectPack } from "../../lib/i18n/access";
import { formatText, formatHtml, parseMessage, sameParams } from "../../lib/i18n/message";
import { createTranslator, pageCanPublish, seoLocalesForPage, SensitiveFallbackError } from "../../lib/i18n/translator";
import { formatMoney } from "../../lib/i18n/format";
import { PACK_MANIFESTS, PUBLICATION_RECORDS, REVIEWERS, SENSITIVE_KEYS } from "../../lib/i18n/packs";

const zh = JSON.parse(readFileSync(new URL("../../messages/zh.json", import.meta.url), "utf8"));
const en = JSON.parse(readFileSync(new URL("../../messages/en.json", import.meta.url), "utf8"));
const R = LOCALE_REGISTRY;
/** 測試用：把 en 視為已公開的 registry（正式 registry 不變） */
const RE: LocaleRegistry = { ...R, locales: { ...R.locales, en: { ...R.locales.en, publication: "public" } } };
const reviewers = { alice: { kind: "human", active: true }, bot: { kind: "ai", active: true }, bob: { kind: "human", active: false } } as const;
const trusted = { registry: R, reviewers: REVIEWERS, publications: PUBLICATION_RECORDS };

const baseZh = () => verifyPack(PACK_MANIFESTS["public|zh-TW"], zh, trusted);

interface MkOpts { scope?: Scope; namespace?: string; revision?: number; kind?: "human" | "baseline"; reviewer?: string; sourceHash?: string | null; status?: PackManifest["status"]; registry?: LocaleRegistry }
async function parts(locale: string, messages: object, o: MkOpts = {}, sourceHash: string | null = null) {
  const h = await contentHash(messages as never);
  const scope = o.scope ?? "public";
  const manifest: PackManifest = { schema: 1, locale, scope, namespace: o.namespace ?? "site", revision: o.revision ?? 1, contentHash: h,
    status: o.status ?? "published", access: scope === "public" ? "anonymous" : scope };
  const record: PublicationRecord = { kind: o.kind ?? "human", reviewerId: o.reviewer ?? "alice", at: "2026-12-07T00:00:00Z", locale, scope,
    namespace: manifest.namespace, revision: manifest.revision, contentHash: h, sourceHash: o.sourceHash !== undefined ? o.sourceHash : sourceHash };
  return { manifest, record };
}
async function mkEn(messages: object = en, o: MkOpts = {}) {
  const base = await baseZh();
  const { manifest, record } = await parts("en", messages, o, base.manifest.contentHash);
  const ctx: TrustContext = { registry: o.registry ?? RE, reviewers, publications: [record], source: base };
  return { base, manifest, record, ctx, pack: () => verifyPack(manifest, messages, ctx) };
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

test("registry R04：order 重複、非正規 BCP47、空 endonym 皆拒；addLocale 採用 spec.bcp47", () => {
  assert.throws(() => validateRegistry({ ...R, order: [...R.order.slice(0, 10), "zh-TW"] }), /重複/);
  assert.throws(() => validateRegistry({ ...R, locales: { ...R.locales, fr: { ...R.locales.fr, bcp47: "FR" } } }), /bcp47/);
  assert.throws(() => validateRegistry({ ...R, locales: { ...R.locales, fr: { ...R.locales.fr, endonym: " " } } }), /endonym/);
  const r12 = addLocale(R, { code: "th-TH", bcp47: "th-TH", endonym: "ไทย", dir: "ltr", fallback: "en" });
  assert.equal(r12.order.length, 12);
  assert.equal(r12.locales["th-TH"].bcp47, "th-TH");
  assert.equal(isPublicLocale(r12, "th-TH"), false);
  assert.equal(R.order.length, 11);
  assert.throws(() => addLocale(R, { code: "xx", bcp47: "not a tag!", endonym: "x", dir: "ltr", fallback: "en" }), /bcp47/);
  assert.throws(() => addLocale(R, { code: "en", bcp47: "en", endonym: "x", dir: "ltr", fallback: null }), /已存在/);
  assert.throws(() => addLocale(R, { code: "yy", bcp47: "yy", endonym: "x", dir: "ltr", fallback: "yy" }), /迴圈/);
});

// ---- manifest / 發布紀錄（R02） ----
test("manifest：本地 zh-TW 基線有效且帶品牌；en draft 不可載入；改一字即雜湊不符", async () => {
  const p = await baseZh();
  assert.ok(isVerifiedPack(p) && Object.isFrozen(p.messages) && Object.isFrozen(p.manifest));
  assert.equal(p.approval.kind, "baseline");
  await assert.rejects(verifyPack(PACK_MANIFESTS["public|en"], en, trusted), /未發布/);
  const tampered = structuredClone(zh); tampered.nav.works = "作品X";
  await assert.rejects(verifyPack(PACK_MANIFESTS["public|zh-TW"], tampered, trusted), /雜湊不符/);
  assert.equal(isVerifiedPack({ ...p }), false); // 同形複製品不帶品牌
});

test("manifest：canonical 雜湊與 key 順序無關", async () => {
  assert.equal(canonicalJson({ b: "1", a: { d: "2", c: "3" } }), canonicalJson({ a: { c: "3", d: "2" }, b: "1" }));
  assert.equal(await contentHash({ a: "1", b: "2" }), await contentHash({ b: "2", a: "1" }));
});

test("R02：雜湊進行中改原物件（TOCTOU）不影響結果——快照先於 await", async () => {
  const { manifest, ctx } = await mkEn();
  const live = structuredClone(en);
  const p = verifyPack({ ...manifest }, live, ctx);
  live.nav.works = "HACKED"; // 驗證尚未完成時竄改
  const pack = await p;
  assert.equal(pack.messages.nav && (pack.messages.nav as Record<string, string>).works, en.nav.works);
});

test("R02：發布紀錄必須完整綁定；跨 locale/scope/namespace/revision 重用皆拒", async () => {
  const { manifest, record, ctx } = await mkEn();
  await verifyPack(manifest, en, ctx);
  for (const bad of [{ locale: "fr" }, { scope: "admin" as const }, { namespace: "other" }, { revision: 2 }]) {
    await assert.rejects(verifyPack(manifest, en, { ...ctx, publications: [{ ...record, ...bad }] }), /受信任發布紀錄/, JSON.stringify(bad));
  }
  await assert.rejects(verifyPack({ ...manifest, namespace: "other" }, en, ctx), /受信任發布紀錄|基線/);
});

test("R02：AI／停用／未知審核人、假 baseline、admin baseline 皆拒；pack 自述不算", async () => {
  const { manifest, record, ctx } = await mkEn();
  for (const reviewerId of ["bot", "bob", "ghost"]) {
    await assert.rejects(verifyPack(manifest, en, { ...ctx, publications: [{ ...record, reviewerId }] }), /可信人工/, reviewerId);
  }
  await assert.rejects(verifyPack(manifest, en, { ...ctx, publications: [{ ...record, kind: "baseline", sourceHash: null }] }), /可信人工|baseline/);
  // 自行簽發的 zh 基線（新內容＋自填 baseline 紀錄，但紀錄不在受信任來源）
  const forged = { ...zh, extra: { x: "新內容" } };
  const f = await parts("zh-TW", forged, { kind: "baseline" });
  await assert.rejects(verifyPack(f.manifest, forged, trusted), /受信任發布紀錄/);
  // admin scope 的 baseline 紀錄即使在名單內也拒
  const adm = await parts("zh-TW", { a: "後台" }, { kind: "baseline", scope: "admin" });
  await assert.rejects(verifyPack(adm.manifest, { a: "後台" }, { ...trusted, publications: [adm.record] }), /可信人工|baseline/);
  // manifest 帶 approval 欄位也沒用（不讀）
  await assert.rejects(verifyPack({ ...f.manifest, approval: { kind: "baseline" } } as never, forged, trusted), /受信任發布紀錄/);
});

test("R02：基線改版 → 譯文 sourceHash 過期即拒；缺基線 pack 拒", async () => {
  const { manifest, record, ctx } = await mkEn();
  await assert.rejects(verifyPack(manifest, en, { ...ctx, publications: [{ ...record, sourceHash: "sha256-" + "0".repeat(64) }] }), /過期/);
  await assert.rejects(verifyPack(manifest, en, { ...ctx, source: undefined }), /基線 pack/);
  await assert.rejects(verifyPack(manifest, en, { ...ctx, source: { ...ctx.source! } }), /基線 pack/); // 偽造基線
});

test("R02：純 JSON 快照——accessor、陣列、空字串、非安全整數 revision、格式錯 hash 皆拒", async () => {
  const { manifest, ctx } = await mkEn();
  const withGetter = { nav: {} as Record<string, string> };
  Object.defineProperty(withGetter.nav, "works", { get: () => "x", enumerable: true });
  await assert.rejects(verifyPack(manifest, withGetter, ctx), /accessor/);
  await assert.rejects(verifyPack(manifest, { nav: ["a"] }, ctx), /一般物件/);
  await assert.rejects(verifyPack(manifest, { nav: { works: "  " } }, ctx), /空字串/);
  await assert.rejects(verifyPack({ ...manifest, revision: 2 ** 53 }, en, ctx), /安全整數/);
  await assert.rejects(verifyPack({ ...manifest, contentHash: "abc" }, en, ctx), /格式/);
  await assert.rejects(verifyPack(null as never, en, ctx), /manifest/);
});

test("R02/R04：譯文含基線不存在的 key、參數集合或型別不符、文法錯誤皆拒", async () => {
  await assert.rejects((await mkEn({ nav: { works: "Works", bogus: "x" } })).pack(), /不存在的 key/);
  const base = await baseZh();
  // 找一個基線無參數的 key，譯文偷加參數
  await assert.rejects((await mkEn({ nav: { works: "Works {x}" } })).pack(), /參數/);
  await assert.rejects((await mkEn({ nav: { works: "Works {" } })).pack(), /文法|參數/);
  assert.ok(base);
});

// ---- 存取控制（R01） ----
test("R01 access：只收已驗證 public pack；偽造、錯 key、未公開語系、私有 scope 皆拒（私有＝BLOCKED）", async () => {
  const zhPack = await baseZh();
  const sel = selectPack({ "public|zh-TW": zhPack }, "public", "zh-TW", R);
  assert.equal(sel.private, false);
  assert.match(sel.cacheKey, /^anonymous\|public\|zh-TW\|site\|r1\|sha256-/);
  assert.throws(() => selectPack({ "public|zh-TW": { ...zhPack } }, "public", "zh-TW", R), /偽造/);
  assert.throws(() => selectPack({ "public|zh-TW": JSON.parse(JSON.stringify(zhPack)) }, "public", "zh-TW", R), /偽造/);
  assert.throws(() => selectPack({}, "public", "zh-TW", R), /不存在/);
  assert.throws(() => selectPack({ "public|en": zhPack }, "public", "en", RE), /不符/);
  assert.throws(() => selectPack({ "public|zh-TW": zhPack }, "public", "en", R), /非公開/);
  for (const scope of ["member", "admin"] as const) assert.throws(() => selectPack({ [`${scope}|zh-TW`]: zhPack }, scope, "zh-TW", R), /BLOCKED/);
  assert.throws(() => selectPack({}, "bogus" as never, "zh-TW", R), /未知 scope/);
  assert.throws(() => selectPack({}, "public", "xx", R), /未知 locale/);
});

test("R01 translator：preview BLOCKED；偽造 pack、locale 錯位、非 public pack 拒；未公開語系的 pack 不參與回退", async () => {
  const zhPack = await baseZh();
  assert.throws(() => createTranslator({ registry: R, packs: { "zh-TW": zhPack }, locale: "zh-TW", mode: "preview" }), /BLOCKED/);
  assert.throws(() => createTranslator({ registry: R, packs: { "zh-TW": { ...zhPack } }, locale: "zh-TW" }), /偽造/);
  const { pack } = await mkEn();
  const enPack = await pack();
  assert.throws(() => createTranslator({ registry: RE, packs: { "zh-TW": enPack }, locale: "zh-TW" }), /不符/);
  assert.throws(() => createTranslator({ registry: R, packs: { "zh-TW": zhPack, en: enPack }, locale: "en" }), /非公開/);
  // 正式 registry（en 未公開）下，即使給了 en pack 也不會被用到
  const t = createTranslator({ registry: R, packs: { "zh-TW": zhPack, en: enPack }, locale: "zh-TW" });
  assert.equal(t.t("nav.works"), "作品");
});

// ---- 訊息格式（R04） ----
test("message：具名參數、缺參數拋錯、純文字與 HTML 文字節點 escape", () => {
  assert.equal(formatText("共 {n} 件：{name}", { n: 3, name: "戒指" }), "共 3 件：戒指");
  assert.throws(() => formatText("{name}", {}), /缺必填參數/);
  assert.throws(() => formatText("{name}", { name: {} as never }), /型別/);
  assert.equal(formatText("<b>{x}</b>", { x: "<i>" }), "<b><i></b>");
  assert.equal(formatHtml("<b>{x}</b>", { x: "<i>&" }), "&lt;b&gt;&lt;i&gt;&amp;&lt;/b&gt;");
});

test("message：複數走 Intl.PluralRules（ar few/many；=0 優先）", () => {
  const t = "{n, plural, =0 {無} one {# 件} few {# 少} many {# 多} other {# 件以上}}";
  assert.equal(formatText(t, { n: 0 }, "ar"), "無");
  assert.equal(formatText(t, { n: 3 }, "ar"), "3 少");
  assert.equal(formatText(t, { n: 11 }, "ar"), "11 多");
  assert.equal(formatText(t, { n: 1 }, "en"), "1 件");
  assert.equal(formatText(t, { n: 5 }, "zh-TW"), "5 件以上");
  assert.throws(() => formatText(t, { n: -1 }), /非負整數/);
});

test("R04 message：迷你文法完整消耗，未支援句型 fail closed", () => {
  const bad = [
    "{n, plural, one {x}}",                       // 缺 other
    "{n, plural, one {x} one {y} other {z}}",     // 重複
    "{n, plural, uno {x} other {y}}",             // 錯拼選擇器
    "{n, plural, one {x} other {y} trailing}",    // 殘餘
    "{n, plural, other {a {b} c}}",               // 巢狀
    "{n, plurl, other {x}}",                      // 錯拼 plural
    "{g, select, a {x} other {y}}",               // select 未支援
    "Hi {bad-name}", "Hi {}", "Hi }", "Hi {x",
  ];
  for (const b of bad) assert.throws(() => parseMessage(b), /./, b);
  assert.equal(sameParams("共 {n} 件", "{n} items"), true);
  assert.equal(sameParams("共 {n} 件", "{m} items"), false);
  assert.equal(sameParams("{n, plural, other {# 件}}", "{n} items"), false); // 型別不同
});

test("R04 message：現有 zh.json／en.json 每個字串都符合文法", () => {
  const walk = (o: object): string[] => Object.values(o).flatMap((v) => (typeof v === "string" ? [v] : walk(v)));
  for (const s of [...walk(zh), ...walk(en)]) assert.doesNotThrow(() => parseMessage(s), s);
});

// ---- translator 回退／敏感／頁面發布（R03） ----
test("R03 translator：回退只經公開語系並標記；敏感 key 不得回退", async () => {
  const zhPack = await baseZh();
  const tr = createTranslator({ registry: R, packs: { "zh-TW": zhPack }, locale: "zh-TW" });
  assert.equal(tr.t("nav.works"), "作品");
  assert.equal(tr.resolve("inquiry.submit").fallback, false);
  assert.throws(() => createTranslator({ registry: R, packs: { "zh-TW": zhPack }, locale: "en" }), /非公開/);
  assert.throws(() => tr.t("nav.nope" as never), /未知 key/);
  const { pack } = await mkEn({ nav: en.nav });
  const enPack = await pack();
  const te = createTranslator({ registry: RE, packs: { "zh-TW": zhPack, en: enPack }, locale: "en" });
  assert.equal(te.t("nav.works"), en.nav.works);
  const r = te.resolve("works.pageTitle");
  assert.deepEqual([r.usedLocale, r.mixedLanguage], ["zh-TW", true]);
  assert.throws(() => te.t("inquiry.submit"), SensitiveFallbackError);
});

test("R03 pageCanPublish：缺 pack／錯 scope／缺任何 key／空頁面都封鎖；SEO 只列真正可發布的語系", async () => {
  const zhPack = await baseZh();
  assert.deepEqual(pageCanPublish(R, { "zh-TW": zhPack }, "zh-TW", ["inquiry.submit", "nav.works"]), { blocked: false, missing: [], sensitiveMissing: [] });
  assert.equal(pageCanPublish(R, { "zh-TW": zhPack }, "zh-TW", []).blocked, true);
  assert.throws(() => pageCanPublish(R, { "zh-TW": zhPack }, "en", ["nav.works"]), /非公開/);
  // en 公開但沒有 pack → 非敏感頁面也封鎖
  const noPack = pageCanPublish(RE, { "zh-TW": zhPack }, "en", ["nav.works"]);
  assert.equal(noPack.blocked, true);
  // 偽造 pack 不算
  assert.equal(pageCanPublish(RE, { en: { ...zhPack, manifest: { ...zhPack.manifest, locale: "en" } } }, "en", ["nav.works"]).blocked, true);
  // en 有 pack 但缺非敏感 key → 仍封鎖；缺敏感 key 另列出
  const { pack } = await mkEn({ nav: en.nav });
  const enPack = await pack();
  const res = pageCanPublish(RE, { "zh-TW": zhPack, en: enPack }, "en", ["nav.works", "works.pageTitle", "inquiry.submit"]);
  assert.deepEqual(res, { blocked: true, missing: ["works.pageTitle", "inquiry.submit"], sensitiveMissing: ["inquiry.submit"] });
  assert.deepEqual(seoLocalesForPage(RE, { "zh-TW": zhPack, en: enPack }, ["nav.works"]), ["zh-TW", "en"]);
  assert.deepEqual(seoLocalesForPage(RE, { "zh-TW": zhPack, en: enPack }, ["nav.works", "works.pageTitle"]), ["zh-TW"]);
  assert.ok(SENSITIVE_KEYS.has("inquiry.submit"));
});

// ---- 數值（R04） ----
test("R04 format：預設不捨入（0.01、92.50 保留）；大額小數不失精度；捨入需明確且標記；幣別須受支援", () => {
  assert.match(formatMoney("92.50", "TWD", "en").display, /92\.50/);
  assert.match(formatMoney("0.01", "USD", "en").display, /0\.01/);
  const big = "12345678901234567.89";
  const m = formatMoney(big, "TWD", "zh-TW");
  assert.equal(m.rawValue, big);
  assert.equal(m.display.replace(/[^\d]/g, ""), "1234567890123456789");
  assert.equal(m.rounded, false);
  assert.match(formatMoney("1234.50", "EUR", "de").display, /1\.234,50/);
  assert.match(formatMoney("1234.50", "EUR", "fr").display, /1\s?234,50/);
  assert.ok(formatMoney("92.50", "USD", "ar").display.length > 0);
  const r = formatMoney("92.50", "TWD", "zh-TW", { round: { fractionDigits: 0, mode: "halfExpand" } });
  assert.deepEqual([r.rounded, r.rawValue], [true, "92.50"]);
  assert.match(r.display, /93/);
  assert.throws(() => formatMoney(1500 as never, "TWD", "en"), /Decimal/);
  assert.throws(() => formatMoney("1500", "twd", "en"), /ISO 4217/);
  assert.throws(() => formatMoney("1500", "ABC", "en"), /ISO 4217/);
  assert.throws(() => formatMoney("01.5", "TWD", "en"), /Decimal/);
  assert.equal(formatText("{s}", { s: "Tiếng Việt" }), "Tiếng Việt");
});
