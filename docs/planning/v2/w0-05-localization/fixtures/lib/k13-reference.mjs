// W0-05 K13 共享參考函式（驗證器與消費端範例共用，防 consumer/reference 分歧）
// 置於 fixtures/lib/：避免被 `node --test fixtures/*.mjs` 當成測試檔計數（R1 複核指出第 19 項即此檔）。
// 純 Node、無依賴。這是「契約參考實作」，非正式 runtime；真 ACL/RBAC/CAS/CDN/atomic switch/SSR/完整 CLDR = NOT_RUN（轉 H）。

export const KNOWN_STATUS = new Set(["draft", "reviewed", "published", "stale"]);
export const KNOWN_ACCESS = new Set(["anonymous", "member", "admin"]);
// scope → 唯一允許的 access（不可降級：admin/member pack 標成 anonymous 一律拒）
export const SCOPE_ACCESS = Object.freeze({ public: "anonymous", member: "member", admin: "admin" });

export function isFresh(src, tr) { return !!tr && !!src && tr.sourceHash === src.hash; }
export function needsRetranslation(src, tr) { return !tr || tr.sourceHash !== src.hash; }

// ---- 可信審核證據：reviewedBy 必須是名冊內「啟用中的人類」審核人；AI 身分字串/未知 id 一律不算 ----
export function isTrustedReviewer(reviewers, id) {
  if (!reviewers || typeof reviewers !== "object") throw new Error("缺可信審核人名冊，fail closed");
  const r = typeof id === "string" ? reviewers[id] : undefined;
  return !!r && r.kind === "human" && r.active === true;
}

// ---- F01 統一發布/核准 guard ----
export function canPublish(src, tr, reviewers) {
  if (!tr || !KNOWN_STATUS.has(tr.status)) return false;                       // 未知/缺狀態
  if (tr.status !== "reviewed" && tr.status !== "published") return false;     // draft/stale（含同 hash 的 stale）
  if (!isFresh(src, tr)) return false;                                         // hash 不符
  return isTrustedReviewer(reviewers, tr.reviewedBy);                          // AI/未知審核人不算核准
}
// 發布＝明確的 reviewed→published 轉移；舊 published 版本不可變，新版本 version+1（真 CAS/競態轉 H）
export function publishTranslation(src, current, incoming, reviewers) {
  if (!incoming || !KNOWN_STATUS.has(incoming.status)) throw new Error("未知/缺翻譯狀態，拒絕");
  if (incoming.status !== "reviewed") throw new Error(`只允許 reviewed→published，拒絕狀態：${incoming.status}`);
  if (needsRetranslation(src, incoming)) throw new Error("stale 不可發布（sourceHash 不符）");
  if (!isTrustedReviewer(reviewers, incoming.reviewedBy)) throw new Error("須可信人工審核人核准（AI/匯入/未知身分不得核准）");
  if (current && current.status === "published" && current.authority === "human" && incoming.authority === "ai")
    throw new Error("不得以 AI 草稿覆蓋人工已核准歷史");
  const version = ((current && current.version) || 0) + 1;
  return { published: Object.freeze({ ...incoming, status: "published", version }), previous: current ? Object.freeze({ ...current }) : null };
}

// ---- F02 公開性 ----
export function isPublicLocale(registry, code) { const l = registry.locales[code]; return !!l && l.enabled === true && l.approved === true; }
export function publicSeoLocales(registry) { return Object.keys(registry.locales).filter(c => isPublicLocale(registry, c)); }
export function assertPublicLocale(registry, code) { if (!isPublicLocale(registry, code)) throw new Error(`非公開語系，拒絕對外提供：${code}`); }

// 頁面發布資格：語系須公開 + 敏感 key 須可信核准（fallback 不得冒充已翻譯）
export function pageCanPublish(registry, sourceRegistry, translations, locale, keysOnPage, reviewers) {
  assertPublicLocale(registry, locale);
  const missing = [];
  for (const key of keysOnPage) {
    const src = sourceRegistry[key];
    if (!src) throw new Error(`頁面引用未知 key：${key}`);
    if (src.sensitive && !canPublish(src, translations[`${key}|${locale}`], reviewers)) missing.push(key);
  }
  return { blocked: missing.length > 0, missing };
}

export function addLocale(registry, code, spec) {
  if (registry.locales[code]) throw new Error(`locale 已存在：${code}`);
  for (const f of ["bcp47", "endonym", "dir", "fallback"]) if (!(f in spec)) throw new Error(`新增 locale 缺必填：${f}`);
  if (!["ltr", "rtl"].includes(spec.dir)) throw new Error(`dir 僅 ltr/rtl：${spec.dir}`);
  if (spec.fallback === code) throw new Error(`fallback 不可指向自己：${code}`);
  if (spec.fallback !== null && !registry.locales[spec.fallback]) throw new Error(`fallback 未知：${spec.fallback}`);
  return { ...registry, locales: { ...registry.locales, [code]: spec } }; // 不觸 sourceRegistry（零頁面複製、零語言欄位）
}

export function applySourceRevision(sourceRegistry, translations, key, newHash) {
  if (!sourceRegistry[key]) throw new Error(`未知 source key：${key}`);
  const src = { ...sourceRegistry, [key]: { ...sourceRegistry[key], hash: newHash, rev: sourceRegistry[key].rev + 1 } };
  const trs = { ...translations }; const affected = [];
  for (const [k, v] of Object.entries(trs)) if (k.startsWith(key + "|")) { trs[k] = { ...v, status: "stale" }; affected.push(k); }
  return { sourceRegistry: src, translations: trs, affectedKeys: affected };
}

// mode "public"：入口語系須公開（未公開語系直接讀取拒）、只認 published + 可信核准；回退鏈略過非公開語系。
// mode "preview"：允 reviewed，限內部預覽。回退鏈擋自我/循環/無效 dir/未知 locale/未知 key。
export function resolveForRuntime(translations, sourceRegistry, key, locale, registry, { mode = "public", reviewers } = {}) {
  if (mode !== "public" && mode !== "preview") throw new Error(`未知 mode：${mode}`);
  if (!sourceRegistry[key]) throw new Error(`未知 key：${key}`);
  if (!registry.locales[locale]) throw new Error(`未知 locale：${locale}`);
  if (mode === "public") assertPublicLocale(registry, locale);
  const visited = new Set(); let cur = locale;
  while (cur) {
    if (visited.has(cur)) throw new Error(`fallback 迴圈：${cur}`); visited.add(cur);
    const loc = registry.locales[cur]; if (!loc) throw new Error(`未知 locale：${cur}`);
    if (!["ltr", "rtl"].includes(loc.dir)) throw new Error(`無效 dir：${cur}`);
    const tr = translations[`${key}|${cur}`];
    const eligible = mode === "preview" || isPublicLocale(registry, cur);
    const usable = eligible && !!tr && isFresh(sourceRegistry[key], tr) && isTrustedReviewer(reviewers, tr.reviewedBy)
      && (mode === "preview" ? (tr.status === "reviewed" || tr.status === "published") : tr.status === "published");
    if (usable) return { value: tr.value, usedLocale: cur, dir: loc.dir, fallback: cur !== locale, mixedLanguage: cur !== locale };
    if (loc.fallback === cur) throw new Error(`self-fallback：${cur}`);
    cur = loc.fallback;
  }
  const def = registry.defaultLocale;
  return { value: sourceRegistry[key].source, usedLocale: def, dir: registry.locales[def]?.dir ?? "ltr", fallback: true, mixedLanguage: true }; // bundled 原文，非「已翻譯」
}

// ---- F03 pack 存取控制 fail-closed ----
export function selectPack(packs, scope, locale, session, registry) {
  if (!Object.hasOwn(SCOPE_ACCESS, scope)) throw new Error(`未知 scope，fail closed：${scope}`);
  if (!registry || !registry.locales) throw new Error("缺 locale registry，fail closed");
  if (!registry.locales[locale]) throw new Error(`未知 locale，fail closed：${locale}`);
  if (scope !== "admin") assertPublicLocale(registry, locale);                 // 未公開語系的 public/member pack 不外流
  const pack = packs[`${scope}|${locale}`];
  if (!pack) throw new Error(`pack 不存在：${scope}|${locale}`);
  if (pack.status !== "published") throw new Error("pack 未發布，fail closed");
  if (pack.scope !== scope || pack.locale !== locale) throw new Error("pack scope/locale 不符，fail closed");
  if (!KNOWN_ACCESS.has(pack.access)) throw new Error(`未知 access，fail closed：${pack.access}`);
  if (pack.access !== SCOPE_ACCESS[scope]) throw new Error(`pack 權限降級/不符（${scope} 須 ${SCOPE_ACCESS[scope]}，實為 ${pack.access}），fail closed`);
  const authed = !!session && session.authenticated === true;                  // 僅布林 true；"false"/1/"yes" 皆不算
  const role = authed && typeof session.role === "string" ? session.role : "anonymous";
  if (pack.access === "admin" && !(authed && (role === "admin" || role === "staff"))) throw new Error("FORBIDDEN：非管理者不得讀 admin pack");
  if (pack.access === "member" && !authed) throw new Error("FORBIDDEN：未登入不得讀 member pack");
  return { pack, cacheKey: `${pack.access}|${scope}|${locale}|v${pack.version}|${pack.hash}`, private: pack.access !== "anonymous" };
}

// ---- F03 輸出安全契約：resolveMessage 回傳「純文字安全字串」——模板靜態文字與參數一律 escape；
// 不支援任意 HTML／富文案（受限富文案另立契約轉 F/H）；完整 ICU/CLDR parser 不自造（待選型）。----
export function escapeText(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
export function resolveMessage(message, params = {}) {
  if (typeof message !== "string") throw new Error("模板須為字串");
  const plural = message.match(/^\{(\w+),\s*plural,\s*(.+)\}$/s);
  if (plural) {
    const name = plural[1];
    if (!(name in params)) throw new Error(`複數缺參數：${name}`);
    const count = params[name]; if (typeof count !== "number" || !Number.isInteger(count) || count < 0) throw new Error(`複數參數須為非負整數：${name}`);
    const opts = {}; const re = /(=\d+|zero|one|two|few|many|other)\s*\{([^{}]*)\}/g; let m;
    while ((m = re.exec(plural[2]))) opts[m[1]] = m[2];
    const chosen = opts["=" + count] ?? (count === 1 ? opts.one : opts.other); // 簡化規則；ar few/many 等完整 CLDR NOT_RUN
    if (chosen == null) throw new Error("複數分支不足（缺 other）");
    return escapeText(chosen).replace(/#/g, String(count));
  }
  return message.split(/(\{\w+\})/).map(part => {
    const ph = part.match(/^\{(\w+)\}$/);
    if (!ph) return escapeText(part);                                            // 模板靜態文字也 escape
    const n = ph[1];
    if (!(n in params)) throw new Error(`缺必填參數：${n}`);
    const v = params[n];
    if (typeof v !== "string" && typeof v !== "number") throw new Error(`參數型別須為字串或數字：${n}`);
    return escapeText(v);
  }).join("");
}

// ---- F04 金額 ----
export function formatMoneyRaw(amount, currency) {
  if (!/^\d+\.\d{2}$/.test(amount)) throw new Error(`金額須 Decimal 字串恰 2 位：${amount}`);
  const [i, f] = amount.split(".");
  return { rawValue: amount, currency, displaySimplified: `${i.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${f} ${currency}`, cldr: "NOT_RUN" };
}
// 可靠 locale formatter：執行環境 Intl/ICU，直接吃 Decimal 字串（不轉 Number，大額不失精度）；瀏覽器/SSR 一致性轉 H
export function formatMoneyLocale(amount, currency, locale) {
  if (!/^\d+\.\d{2}$/.test(amount)) throw new Error(`金額須 Decimal 字串恰 2 位：${amount}`);
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`幣別須 ISO 4217 三碼：${currency}`);
  const nf = new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "code", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return { display: nf.format(amount), rawValue: amount, currency, icu: (globalThis.process && process.versions.icu) || "runtime" };
}

// ---- F04b 不可變發出紀錄：版本證據由「實際使用的 pack + template key」推導，呼叫端不得自填 template/版本 ----
export function buildSentRecord({ messageId, at, pack, templateKey, sourceRegistry, translations, reviewers, params, requestedLocale, rawValues }) {
  if (typeof messageId !== "string" || !messageId) throw new Error("缺 messageId，拒建紀錄");
  if (typeof at !== "string" || Number.isNaN(Date.parse(at))) throw new Error("缺/無效發出時間 at，拒建紀錄");
  if (typeof requestedLocale !== "string" || !requestedLocale) throw new Error("缺 requestedLocale，拒建紀錄");
  if (!pack || pack.status !== "published" || !pack.locale || pack.version == null || !pack.hash) throw new Error("缺已發布 pack 版本證據，拒建紀錄");
  if (pack.scope !== "member" && pack.scope !== "admin") throw new Error("通知須使用私有 pack（member/admin）");
  const src = sourceRegistry[templateKey];
  if (!src) throw new Error(`未知 template key：${templateKey}`);
  const tr = translations[`${templateKey}|${pack.locale}`];
  if (!tr || tr.status !== "published" || !canPublish(src, tr, reviewers)) throw new Error("template 在該 pack 語系無已發布可信版本，拒建紀錄");
  if (!rawValues || typeof rawValues !== "object") throw new Error("缺原始值 rawValues");
  return Object.freeze({
    messageId, at, requestedLocale,
    usedLocale: pack.locale, packScope: pack.scope, packVersion: pack.version, packHash: pack.hash,
    templateKey, templateSourceRev: src.rev, templateSourceHash: tr.sourceHash, templateReviewedBy: tr.reviewedBy,
    renderedBody: resolveMessage(tr.value, params), rawValues: Object.freeze({ ...rawValues }),
  });
}
