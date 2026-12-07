// W0-05 K13 共享參考函式（驗證器與消費端範例共用，防 consumer/reference 分歧；R1-F 點名）
// 純 Node、無依賴。這是「契約參考實作」，非正式 runtime。真 ACL/CDN/atomic switch/完整 CLDR = NOT_RUN。

export const KNOWN_STATUS = new Set(["draft", "reviewed", "published", "stale"]);
export const KNOWN_ACCESS = new Set(["anonymous", "member", "admin"]);

export function isFresh(src, tr) { return !!tr && !!src && tr.sourceHash === src.hash; }
export function needsRetranslation(src, tr) { return !tr || tr.sourceHash !== src.hash; }

// ---- F01 統一發布/核准 guard：reviewed/published + 新鮮 + 有人工審核人；AI/匯入不得自審；未知狀態/stale 拒 ----
export function canPublish(src, tr) {
  if (!tr || !KNOWN_STATUS.has(tr.status)) return false;   // 未知/缺狀態拒
  if (!isFresh(src, tr)) return false;                      // stale（hash 不符）拒
  if (tr.status !== "reviewed" && tr.status !== "published") return false; // draft/stale 拒
  if (!tr.reviewedBy) return false;                         // 無人工審核人 → 拒（AI 不能自標 reviewed）
  return true;
}
export function publishTranslation(src, current, incoming) {
  if (!incoming || !KNOWN_STATUS.has(incoming.status)) throw new Error("未知/缺翻譯狀態，拒絕");
  if (needsRetranslation(src, incoming)) throw new Error("stale 不可發布（sourceHash 不符）");
  if (incoming.status === "draft") throw new Error("draft 不可直接發布，須人工 reviewed");
  if (!incoming.reviewedBy) throw new Error("須人工審核人核准（AI/匯入不得自審）");
  if (current && current.status === "published" && current.authority === "human" && incoming.authority === "ai")
    throw new Error("不得以 AI 草稿覆蓋人工已核准歷史（合法人工再核准才切換；真 CAS 待 H）");
  return { ...incoming, status: "published" };
}
// 敏感內容頁面發布阻擋：敏感 key 無可發布翻譯 → 阻擋（fallback 不得冒充已翻譯）
export function pageCanPublish(sourceRegistry, translations, locale, keysOnPage) {
  const missing = [];
  for (const key of keysOnPage) {
    const src = sourceRegistry[key];
    if (!src) throw new Error(`頁面引用未知 key：${key}`);
    if (src.sensitive && !canPublish(src, translations[`${key}|${locale}`])) missing.push(key);
  }
  return { blocked: missing.length > 0, missing };
}

// ---- F02 擴充 / 公開性 / 回退（擋自我、循環、無效 dir、未知 key；公開只認已發布）----
export function addLocale(registry, code, spec) {
  if (registry.locales[code]) throw new Error(`locale 已存在：${code}`);
  for (const f of ["bcp47", "endonym", "dir", "fallback"]) if (!(f in spec)) throw new Error(`新增 locale 缺必填：${f}`);
  if (!["ltr", "rtl"].includes(spec.dir)) throw new Error(`dir 僅 ltr/rtl：${spec.dir}`);
  if (spec.fallback !== null && spec.fallback !== code && !registry.locales[spec.fallback]) throw new Error(`fallback 未知：${spec.fallback}`);
  if (spec.fallback === code) throw new Error(`fallback 不可指向自己：${code}`);
  return { ...registry, locales: { ...registry.locales, [code]: spec } }; // 不觸 sourceRegistry（零頁面複製、零語言欄位）
}
export function isPublicLocale(registry, code) { const l = registry.locales[code]; return !!l && l.enabled === true && l.approved === true; }
export function publicSeoLocales(registry) { return Object.keys(registry.locales).filter(c => isPublicLocale(registry, c)); }
export function assertPublicLocale(registry, code) { if (!isPublicLocale(registry, code)) throw new Error(`非公開語系，拒絕對外提供：${code}`); }

export function applySourceRevision(sourceRegistry, translations, key, newHash) {
  if (!sourceRegistry[key]) throw new Error(`未知 source key：${key}`);
  const src = { ...sourceRegistry, [key]: { ...sourceRegistry[key], hash: newHash, rev: sourceRegistry[key].rev + 1 } };
  const trs = { ...translations }; const affected = [];
  for (const [k, v] of Object.entries(trs)) if (k.startsWith(key + "|")) { trs[k] = { ...v, status: "stale" }; affected.push(k); }
  return { sourceRegistry: src, translations: trs, affectedKeys: affected };
}

// mode: "public" 只認 published；"preview" 另允 reviewed。回退鏈擋自我/循環/無效 dir/未知 locale。
export function resolveForRuntime(translations, sourceRegistry, key, locale, registry, { mode = "public" } = {}) {
  if (!sourceRegistry[key]) throw new Error(`未知 key：${key}`);
  const visited = new Set(); let cur = locale;
  while (cur) {
    if (visited.has(cur)) throw new Error(`fallback 迴圈：${cur}`); visited.add(cur);
    const loc = registry.locales[cur]; if (!loc) throw new Error(`未知 locale：${cur}`);
    if (!["ltr", "rtl"].includes(loc.dir)) throw new Error(`無效 dir：${cur}`);
    const tr = translations[`${key}|${cur}`];
    const usable = mode === "preview"
      ? (tr && isFresh(sourceRegistry[key], tr) && (tr.status === "reviewed" || tr.status === "published") && tr.reviewedBy)
      : (tr && tr.status === "published" && isFresh(sourceRegistry[key], tr) && tr.reviewedBy);
    if (usable) return { value: tr.value, usedLocale: cur, fallback: cur !== locale, mixedLanguage: cur !== locale };
    if (loc.fallback === cur) throw new Error(`self-fallback：${cur}`);
    cur = loc.fallback;
  }
  return { value: sourceRegistry[key].source, usedLocale: registry.defaultLocale, fallback: true, mixedLanguage: true }; // bundled 預設；非「已翻譯」
}

// ---- F03 pack 存取控制 fail-closed：檢 status/scope/locale/未知 access；私有不走公共快取 ----
export function selectPack(packs, scope, locale, session) {
  const pack = packs[`${scope}|${locale}`];
  if (!pack) throw new Error(`pack 不存在：${scope}|${locale}`);
  if (pack.status !== "published") throw new Error("pack 未發布，fail closed");
  if (pack.scope !== scope || pack.locale !== locale) throw new Error("pack scope/locale 不符，fail closed");
  if (!KNOWN_ACCESS.has(pack.access)) throw new Error(`未知 access，fail closed：${pack.access}`);
  const role = (session && session.role) || "anonymous";
  const authed = !!(session && session.authenticated);
  if (pack.access === "admin" && !(authed && (role === "admin" || role === "staff"))) throw new Error("FORBIDDEN：非管理者不得讀 admin pack");
  if (pack.access === "member" && !authed) throw new Error("FORBIDDEN：未登入不得讀 member pack");
  return { pack, cacheKey: `${pack.access}|${scope}|${locale}|v${pack.version}`, private: pack.access !== "anonymous" };
}

// ---- F03 內容安全：預設 escape，不解析任意 HTML；完整 ICU/CLDR 不自造（NOT_RUN）----
export function escapeText(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
export function resolveMessage(message, params = {}, { escape = true } = {}) {
  const plural = message.match(/^\{(\w+),\s*plural,\s*(.+)\}$/s);
  if (plural) {
    const name = plural[1];
    if (!(name in params)) throw new Error(`複數缺參數：${name}`);
    const count = params[name]; if (typeof count !== "number") throw new Error(`複數參數須為數字：${name}`);
    const opts = {}; const re = /(=\d+|zero|one|two|few|many|other)\s*\{([^{}]*)\}/g; let m;
    while ((m = re.exec(plural[2]))) opts[m[1]] = m[2];
    const chosen = opts["=" + count] ?? (count === 1 ? opts.one : opts.other); // 簡化規則；ar few/many 等完整 CLDR NOT_RUN
    if (chosen == null) throw new Error("複數分支不足（缺 other）");
    return chosen.replace(/#/g, String(count));
  }
  return message.replace(/\{(\w+)\}/g, (_, n) => {
    if (!(n in params)) throw new Error(`缺必填參數：${n}`);
    return escape ? escapeText(params[n]) : String(params[n]); // 預設 escape，擋 <script> 原樣輸出
  });
}

// ---- F04 金額：保留 Decimal 原始字串與幣別；顯示為簡化分組（非完整 CLDR）----
export function formatMoneyRaw(amount, currency) {
  if (!/^\d+\.\d{2}$/.test(amount)) throw new Error(`金額須 Decimal 字串恰 2 位：${amount}`);
  const [i, f] = amount.split(".");
  const grouped = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return { rawValue: amount, currency, displaySimplified: `${grouped}.${f} ${currency}`, cldr: "NOT_RUN" };
}
// ---- F04 不可變發出紀錄：template 來自 pack、記 usedLocale/版本/原值；切換偏好不回寫舊單據 ----
export function buildSentRecord({ messageId, template, templateVersion, params, requestedLocale, usedLocale, packVersion, rawValues, at }) {
  if (!template) throw new Error("通知須由 pack 提供 template，不得硬編");
  return Object.freeze({
    messageId, requestedLocale, usedLocale, packVersion, templateVersion,
    renderedBody: resolveMessage(template, params), rawValues: Object.freeze({ ...rawValues }), at,
  });
}

// ---- F04（R1 複核補強）可靠 locale formatter：執行環境內建 Intl/ICU，直接吃 Decimal 字串（不轉 Number，大額不失精度）----
// 顯示依 locale；rawValue/currency 永不因語言改變。結果依 runtime ICU 版本，瀏覽器/SSR 一致性 = NOT_RUN。
export function formatMoneyLocale(amount, currency, locale) {
  if (!/^\d+\.\d{2}$/.test(amount)) throw new Error(`金額須 Decimal 字串恰 2 位：${amount}`);
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`幣別須 ISO 4217 三碼：${currency}`);
  const nf = new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "code", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return { display: nf.format(amount), rawValue: amount, currency, icu: (globalThis.process && process.versions.icu) || "runtime" };
}
