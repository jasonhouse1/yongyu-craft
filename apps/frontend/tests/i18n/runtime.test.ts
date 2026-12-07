// K13 runtime 測試（node:test；零新依賴）— 含 #64 R1／R2 負例
// 跑法（apps/frontend）：
//   CI（Node 20）：node --conditions=react-server --import tsx --test tests/i18n/*.test.ts
//   本機無 tsx 時（Node 22.6+）：node --import ./tests/i18n/register.mjs --test tests/i18n/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LOCALE_REGISTRY, addLocale, validateRegistry, isPublicLocale, publicLocales, type LocaleRegistry } from "../../lib/i18n/registry";
import { validatePack, contentHash, canonicalJson, type PackManifest, type PublicationRecord, type Scope, type ReviewerRegistry } from "../../lib/i18n/manifest";
import { createAuthority } from "../../lib/i18n/authority";
import { formatText, formatHtml, parseMessage, sameParams } from "../../lib/i18n/message";
import { SensitiveFallbackError } from "../../lib/i18n/translator";
import { formatMoney } from "../../lib/i18n/format";
import { PACK_MANIFESTS, PUBLICATION_RECORDS, REVIEWERS, isSensitiveKey, sensitiveKeyList } from "../../lib/i18n/packs";

const zh = JSON.parse(readFileSync(new URL("../../messages/zh.json", import.meta.url), "utf8"));
const en = JSON.parse(readFileSync(new URL("../../messages/en.json", import.meta.url), "utf8"));
const R = LOCALE_REGISTRY;
/** 測試用：把 en 視為已公開的 registry（正式 registry 不變） */
const RE: LocaleRegistry = { ...R, locales: { ...R.locales, en: { ...R.locales.en, publication: "public" } } };
const reviewers: ReviewerRegistry = { alice: { kind: "human", active: true }, bot: { kind: "ai", active: true }, bob: { kind: "human", active: false } };
const ZH_M = PACK_MANIFESTS["public|zh-TW"];

/** 以固定本地來源建的 authority（等同正式設定，但為測試獨立實例） */
const localAuthority = () => createAuthority({ registry: R, reviewers: REVIEWERS, publications: PUBLICATION_RECORDS });

interface MkOpts { scope?: Scope; namespace?: string; revision?: number; kind?: "human" | "baseline"; reviewer?: string; sourceHash?: string | null; status?: PackManifest["status"] }
async function parts(locale: string, messages: object, o: MkOpts = {}) {
  const h = await contentHash(messages as never);
  const scope = o.scope ?? "public";
  const manifest: PackManifest = { schema: 1, locale, scope, namespace: o.namespace ?? "site", revision: o.revision ?? 1, contentHash: h,
    status: o.status ?? "published", access: scope === "public" ? "anonymous" : scope };
  const record: PublicationRecord = { kind: o.kind ?? "human", reviewerId: o.reviewer ?? "alice", at: "2026-12-07T00:00:00Z", locale, scope,
    namespace: manifest.namespace, revision: manifest.revision, contentHash: h,
    sourceHash: o.sourceHash !== undefined ? o.sourceHash : (locale === R.defaultLocale ? null : ZH_M.contentHash) };
  return { manifest, record };
}
/** 建一個含 zh 基線＋指定額外紀錄的 authority，回傳已驗證基線 */
async function authWith(extra: PublicationRecord[], registry: LocaleRegistry = RE, rv: ReviewerRegistry = reviewers) {
  const auth = createAuthority({ registry, reviewers: rv, publications: [...PUBLICATION_RECORDS, ...extra] });
  const base = await auth.verify(ZH_M, zh);
  return { auth, base };
}
async function mkEn(messages: object = en, o: MkOpts = {}) {
  const { manifest, record } = await parts("en", messages, o);
  const { auth, base } = await authWith([record]);
  return { auth, base, manifest, record, pack: () => auth.verify(manifest, messages, base) };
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

// ---- R2-03：基線一致性（隔離：只用副本，不改真實字典） ----
test("R2-03：真實 zh.json 與 manifest 雜湊一致（CI 守門：改字典未更新 manifest 必 FAIL）", async () => {
  assert.equal(await contentHash(zh), ZH_M.contentHash, "messages/zh.json 已變動但 lib/i18n/packs.ts 的 manifest/發布紀錄未更新");
  const p = await localAuthority().verify(ZH_M, zh);
  assert.equal(p.approval.kind, "baseline");
});

test("R2-03：zh 副本改一字、manifest 未更新 → FAIL；合法遞增 revision＋新 hash＋新受信任紀錄 → PASS", async () => {
  const edited = structuredClone(zh); edited.nav.works = "作品集";
  await assert.rejects(localAuthority().verify(ZH_M, edited), /雜湊不符/);
  const h = await contentHash(edited);
  const next = ZH_M.revision + 1;
  const m2: PackManifest = { ...ZH_M, revision: next, contentHash: h };
  await assert.rejects(localAuthority().verify(m2, edited), /受信任發布紀錄/); // 只改 manifest 不夠
  const rec2: PublicationRecord = { ...PUBLICATION_RECORDS[0], revision: next, contentHash: h };
  const auth2 = createAuthority({ registry: R, reviewers: REVIEWERS, publications: [...PUBLICATION_RECORDS, rec2] });
  const p2 = await auth2.verify(m2, edited);
  assert.equal(p2.manifest.revision, next);
});

test("R2-03：未審 en 不會被自動核准（正式設定下 draft 拒、即使改成 published 也無紀錄）", async () => {
  await assert.rejects(localAuthority().verify(PACK_MANIFESTS["public|en"], en), /未發布/);
  await assert.rejects(localAuthority().verify({ ...PACK_MANIFESTS["public|en"], status: "published" }, en), /受信任發布紀錄/);
  assert.deepEqual(Object.keys(REVIEWERS), []);
});

// ---- manifest / 發布紀錄（R02） ----
test("manifest：基線帶品牌且凍結；同形複製品不帶品牌；canonical 雜湊與 key 順序無關", async () => {
  const auth = localAuthority();
  const p = await auth.verify(ZH_M, zh);
  assert.ok(auth.isPack(p) && Object.isFrozen(p.messages) && Object.isFrozen(p.manifest));
  assert.equal(auth.isPack({ ...p }), false);
  assert.equal(canonicalJson({ b: "1", a: { d: "2", c: "3" } }), canonicalJson({ a: { c: "3", d: "2" }, b: "1" }));
  assert.equal(await contentHash({ a: "1", b: "2" }), await contentHash({ b: "2", a: "1" }));
});

test("R2-01：自建 authority／純 validatePack 的產物，不能用在另一個 authority（含正式設定）", async () => {
  // 偽造 zh 基線＋相符 hash＋自填發布紀錄 → 在自建 authority 內「驗證通過」
  const forged = { ...zh, nav: { ...zh.nav, works: "偽造" } };
  const f = await parts("zh-TW", forged, { kind: "baseline" });
  const fake = createAuthority({ registry: R, reviewers: REVIEWERS, publications: [f.record] });
  const fakePack = await fake.verify(f.manifest, forged);
  const raw = await validatePack(f.manifest, forged, { registry: R, reviewers: REVIEWERS, publications: [f.record] });
  const official = localAuthority();
  for (const p of [fakePack, raw]) {
    assert.equal(official.isPack(p), false);
    assert.throws(() => official.createTranslator({ packs: { "zh-TW": p }, locale: "zh-TW" }), /偽造/);
    assert.throws(() => official.selectPack({ "public|zh-TW": p }, "public", "zh-TW"), /偽造/);
    assert.equal(official.pageCanPublish({ "zh-TW": p }, "zh-TW", ["nav.works"]).blocked, true);
  }
  // 另一個 authority 的基線也不能拿來當本 authority 的 source
  const { manifest } = await mkEn();
  await assert.rejects(official.verify(manifest, en, fakePack), /非本 authority/);
  // authority 建立後改原設定不影響
  const pubs = [...PUBLICATION_RECORDS];
  const a = createAuthority({ registry: R, reviewers: REVIEWERS, publications: pubs });
  pubs.push(f.record);
  await assert.rejects(a.verify(f.manifest, forged), /受信任發布紀錄/);
});

test("R2-01：AST 深凍結、敏感清單不可被改動", () => {
  const ast = parseMessage("共 {n} 件");
  assert.ok(Object.isFrozen(ast));
  if (ast.kind === "simple") { assert.ok(Object.isFrozen(ast.parts) && ast.parts.every((p) => Object.isFrozen(p))); }
  assert.throws(() => { (ast as { kind: string }).kind = "plural"; }, TypeError);
  const pl = parseMessage("{n, plural, other {# 件}}");
  if (pl.kind === "plural") assert.throws(() => { (pl.branches as Record<string, string>).other = "x"; }, TypeError);
  assert.equal(formatText("共 {n} 件", { n: 2 }), "共 2 件"); // 快取命中仍是原語意
  const list = sensitiveKeyList();
  list.length = 0; list.push("nav.works");
  assert.equal(isSensitiveKey("inquiry.submit"), true);
  assert.equal(isSensitiveKey("nav.works"), false);
});

test("R02：雜湊進行中改原物件（TOCTOU）不影響結果——快照先於 await", async () => {
  const { auth, base, manifest } = await mkEn();
  const live = structuredClone(en);
  const p = auth.verify({ ...manifest }, live, base);
  live.nav.works = "HACKED";
  const pack = await p;
  assert.equal((pack.messages.nav as Record<string, string>).works, en.nav.works);
});

test("R02：發布紀錄必須完整綁定；跨 locale/scope/namespace/revision 重用皆拒", async () => {
  const { manifest, record } = await parts("en", en);
  for (const bad of [{ locale: "fr" }, { scope: "admin" as const }, { namespace: "other" }, { revision: 2 }]) {
    const { auth, base } = await authWith([{ ...record, ...bad }]);
    await assert.rejects(auth.verify(manifest, en, base), /受信任發布紀錄/, JSON.stringify(bad));
  }
  const { auth, base } = await authWith([record]);
  await auth.verify(manifest, en, base);
  await assert.rejects(auth.verify({ ...manifest, namespace: "other" }, en, base), /受信任發布紀錄|基線/);
});

test("R02：AI／停用／未知審核人、假 baseline、admin baseline 皆拒；manifest 自帶 approval 不讀", async () => {
  const { manifest, record } = await parts("en", en);
  for (const reviewerId of ["bot", "bob", "ghost"]) {
    const { auth, base } = await authWith([{ ...record, reviewerId }]);
    await assert.rejects(auth.verify(manifest, en, base), /可信人工/, reviewerId);
  }
  {
    const { auth, base } = await authWith([{ ...record, kind: "baseline", sourceHash: null }]);
    await assert.rejects(auth.verify(manifest, en, base), /可信人工|baseline/);
  }
  const forged = { ...zh, extra: { x: "新內容" } };
  const f = await parts("zh-TW", forged, { kind: "baseline" });
  await assert.rejects(localAuthority().verify(f.manifest, forged), /受信任發布紀錄/);
  await assert.rejects(localAuthority().verify({ ...f.manifest, approval: { kind: "baseline" } } as never, forged), /受信任發布紀錄/);
  const adm = await parts("zh-TW", { a: "後台" }, { kind: "baseline", scope: "admin" });
  const admAuth = createAuthority({ registry: R, reviewers: REVIEWERS, publications: [adm.record] });
  await assert.rejects(admAuth.verify(adm.manifest, { a: "後台" }), /可信人工|baseline/);
});

test("R02：基線改版 → 譯文 sourceHash 過期即拒；缺基線拒", async () => {
  const { manifest, record } = await parts("en", en, { sourceHash: "sha256-" + "0".repeat(64) });
  const { auth, base } = await authWith([record]);
  await assert.rejects(auth.verify(manifest, en, base), /過期/);
  const ok = await mkEn();
  await assert.rejects(ok.auth.verify(ok.manifest, en), /基線 pack/);
});

test("R02：純 JSON 快照——accessor、陣列、空字串、非安全整數 revision、格式錯 hash 皆拒", async () => {
  const { auth, base, manifest } = await mkEn();
  const withGetter = { nav: {} as Record<string, string> };
  Object.defineProperty(withGetter.nav, "works", { get: () => "x", enumerable: true });
  await assert.rejects(auth.verify(manifest, withGetter, base), /accessor/);
  await assert.rejects(auth.verify(manifest, { nav: ["a"] }, base), /一般物件/);
  await assert.rejects(auth.verify(manifest, { nav: { works: "  " } }, base), /空字串/);
  await assert.rejects(auth.verify({ ...manifest, revision: 2 ** 53 }, en, base), /安全整數/);
  await assert.rejects(auth.verify({ ...manifest, contentHash: "abc" }, en, base), /格式/);
  await assert.rejects(auth.verify(null as never, en, base), /manifest/);
});

test("R02/R04：譯文含基線不存在的 key、參數集合或型別不符、文法錯誤皆拒", async () => {
  await assert.rejects((await mkEn({ nav: { works: "Works", bogus: "x" } })).pack(), /不存在的 key/);
  await assert.rejects((await mkEn({ nav: { works: "Works {x}" } })).pack(), /參數/);
  await assert.rejects((await mkEn({ nav: { works: "Works {" } })).pack(), /文法|參數/);
});

// ---- 存取控制（R01） ----
test("R01 access：只收本 authority 的 public pack；偽造、錯 key、未公開語系、私有 scope（BLOCKED）皆拒", async () => {
  const auth = localAuthority();
  const zhPack = await auth.verify(ZH_M, zh);
  const sel = auth.selectPack({ "public|zh-TW": zhPack }, "public", "zh-TW");
  assert.equal(sel.private, false);
  assert.equal(sel.cacheKey, `anonymous|public|zh-TW|site|r${ZH_M.revision}|${ZH_M.contentHash}`);
  assert.throws(() => auth.selectPack({ "public|zh-TW": { ...zhPack } }, "public", "zh-TW"), /偽造/);
  assert.throws(() => auth.selectPack({ "public|zh-TW": JSON.parse(JSON.stringify(zhPack)) }, "public", "zh-TW"), /偽造/);
  assert.throws(() => auth.selectPack({}, "public", "zh-TW"), /不存在/);
  assert.throws(() => auth.selectPack({ "public|zh-TW": zhPack }, "public", "en"), /非公開/);
  for (const scope of ["member", "admin"] as const) assert.throws(() => auth.selectPack({ [`${scope}|zh-TW`]: zhPack }, scope, "zh-TW"), /BLOCKED/);
  assert.throws(() => auth.selectPack({}, "bogus" as never, "zh-TW"), /未知 scope/);
  assert.throws(() => auth.selectPack({}, "public", "xx"), /未知 locale/);
  const { auth: ae, base } = await authWith([]);
  assert.throws(() => ae.selectPack({ "public|en": base }, "public", "en"), /不符/);
});

test("R01/R2-02 translator：preview BLOCKED；偽造、locale 錯位拒；公開但無自己 pack 的語系不得整頁回退", async () => {
  const auth = localAuthority();
  const zhPack = await auth.verify(ZH_M, zh);
  assert.throws(() => auth.createTranslator({ packs: { "zh-TW": zhPack }, locale: "zh-TW", mode: "preview" }), /BLOCKED/);
  assert.throws(() => auth.createTranslator({ packs: { "zh-TW": { ...zhPack } }, locale: "zh-TW" }), /偽造/);
  const { auth: ae, base, pack } = await mkEn();
  const enPack = await pack();
  assert.throws(() => ae.createTranslator({ packs: { "zh-TW": enPack }, locale: "zh-TW" }), /不符/);
  assert.throws(() => ae.createTranslator({ packs: { "zh-TW": base }, locale: "en" }), /沒有自己的已驗證 pack/);
  assert.throws(() => auth.createTranslator({ packs: { "zh-TW": zhPack }, locale: "en" }), /非公開/);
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
    "{n, plural, one {x}}", "{n, plural, one {x} one {y} other {z}}", "{n, plural, uno {x} other {y}}",
    "{n, plural, one {x} other {y} trailing}", "{n, plural, other {a {b} c}}", "{n, plurl, other {x}}",
    "{g, select, a {x} other {y}}", "Hi {bad-name}", "Hi {}", "Hi }", "Hi {x",
  ];
  for (const b of bad) assert.throws(() => parseMessage(b), /./, b);
  assert.equal(sameParams("共 {n} 件", "{n} items"), true);
  assert.equal(sameParams("共 {n} 件", "{m} items"), false);
  assert.equal(sameParams("{n, plural, other {# 件}}", "{n} items"), false);
});

test("R04 message：現有 zh.json／en.json 每個字串都符合文法", () => {
  const walk = (o: object): string[] => Object.values(o).flatMap((v) => (typeof v === "string" ? [v] : walk(v)));
  for (const s of [...walk(zh), ...walk(en)]) assert.doesNotThrow(() => parseMessage(s), s);
});

// ---- translator 回退／敏感／頁面發布（R03） ----
test("R03 translator：回退只經公開語系並標記；敏感 key 不得回退", async () => {
  const auth = localAuthority();
  const zhPack = await auth.verify(ZH_M, zh);
  const tr = auth.createTranslator({ packs: { "zh-TW": zhPack }, locale: "zh-TW" });
  assert.equal(tr.t("nav.works"), "作品");
  assert.equal(tr.resolve("inquiry.submit").fallback, false);
  assert.throws(() => tr.t("nav.nope" as never), /未知 key/);
  const { auth: ae, base, pack } = await mkEn({ nav: en.nav });
  const enPack = await pack();
  const te = ae.createTranslator({ packs: { "zh-TW": base, en: enPack }, locale: "en" });
  assert.equal(te.t("nav.works"), en.nav.works);
  const r = te.resolve("works.pageTitle");
  assert.deepEqual([r.usedLocale, r.mixedLanguage], ["zh-TW", true]);
  assert.throws(() => te.t("inquiry.submit"), SensitiveFallbackError);
});

test("R03 pageCanPublish：缺 pack／偽造／缺任何 key／空頁面都封鎖；SEO 只列真正可發布的語系", async () => {
  const auth = localAuthority();
  const zhPack = await auth.verify(ZH_M, zh);
  assert.deepEqual(auth.pageCanPublish({ "zh-TW": zhPack }, "zh-TW", ["inquiry.submit", "nav.works"]), { blocked: false, missing: [], sensitiveMissing: [] });
  assert.equal(auth.pageCanPublish({ "zh-TW": zhPack }, "zh-TW", []).blocked, true);
  assert.throws(() => auth.pageCanPublish({ "zh-TW": zhPack }, "en", ["nav.works"]), /非公開/);
  const { auth: ae, base, pack } = await mkEn({ nav: en.nav });
  assert.equal(ae.pageCanPublish({ "zh-TW": base }, "en", ["nav.works"]).blocked, true);
  assert.equal(ae.pageCanPublish({ en: { ...base, manifest: { ...base.manifest, locale: "en" } } }, "en", ["nav.works"]).blocked, true);
  const enPack = await pack();
  const res = ae.pageCanPublish({ "zh-TW": base, en: enPack }, "en", ["nav.works", "works.pageTitle", "inquiry.submit"]);
  assert.deepEqual(res, { blocked: true, missing: ["works.pageTitle", "inquiry.submit"], sensitiveMissing: ["inquiry.submit"] });
  assert.deepEqual(ae.seoLocalesForPage({ "zh-TW": base, en: enPack }, ["nav.works"]), ["zh-TW", "en"]);
  assert.deepEqual(ae.seoLocalesForPage({ "zh-TW": base, en: enPack }, ["nav.works", "works.pageTitle"]), ["zh-TW"]);
});

// ---- 數值（R04） ----
test("R04 format：預設不捨入；大額小數不失精度；捨入需明確且標記；幣別須受支援", () => {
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
