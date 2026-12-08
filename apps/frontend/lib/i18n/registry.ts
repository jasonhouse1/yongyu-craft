/**
 * K13 正式 locale registry（#63 S1）。
 * 依 K13 契約 §6 與 #63 發布門：
 *  - zh-TW＝既有公開基線（保留原站行為）。
 *  - en＝字典存在但「未經人工審核」→ 未公開（en.json 存在 ≠ 核准）。
 *  - 其餘 9 語系：已登錄、未公開。未公開語系的直讀、pack、SEO、切換、快取一律 fail closed。
 *  - 第 12 語系只在測試以 addLocale 驗證擴充性，不寫入正式 registry。
 * 公開與否只能由這份 registry 的 publication 決定；UI 不得自行判斷。
 */

export type Dir = "ltr" | "rtl";
export type Publication = "public" | "unpublished";

export interface LocaleSpec {
  readonly code: string;
  readonly bcp47: string;
  readonly endonym: string;
  readonly dir: Dir;
  /** 回退語系（null＝鏈尾）；回退只會經過「公開」語系，見 resolve.ts */
  readonly fallback: string | null;
  readonly publication: Publication;
  /** 未公開原因／公開依據（審查可讀） */
  readonly note: string;
}

export interface LocaleRegistry {
  readonly defaultLocale: string;
  /** 依顯示順序（亞洲優先），由 registry 產生選單，UI 不自行排序 */
  readonly order: readonly string[];
  readonly locales: Readonly<Record<string, LocaleSpec>>;
}

const L = (code: string, endonym: string, dir: Dir, fallback: string | null, publication: Publication, note: string): LocaleSpec =>
  Object.freeze({ code, bcp47: code, endonym, dir, fallback, publication, note });

const PENDING = "已登錄、未公開：無經人工核准的語言包（#63 發布門）";

export const LOCALE_REGISTRY: LocaleRegistry = Object.freeze({
  defaultLocale: "zh-TW",
  order: Object.freeze(["zh-TW", "zh-CN", "zh-HK", "ja-JP", "ko-KR", "vi-VN", "ms-MY", "en", "fr", "de", "ar"]),
  locales: Object.freeze({
    "zh-TW": L("zh-TW", "繁體中文", "ltr", null, "public", "既有公開基線（原站 messages/zh.json）"),
    "zh-CN": L("zh-CN", "简体中文", "ltr", "zh-TW", "unpublished", PENDING),
    "zh-HK": L("zh-HK", "繁體中文（香港）", "ltr", "zh-TW", "unpublished", PENDING),
    "ja-JP": L("ja-JP", "日本語", "ltr", "en", "unpublished", PENDING),
    "ko-KR": L("ko-KR", "한국어", "ltr", "en", "unpublished", PENDING),
    "vi-VN": L("vi-VN", "Tiếng Việt", "ltr", "en", "unpublished", PENDING),
    "ms-MY": L("ms-MY", "Bahasa Melayu", "ltr", "en", "unpublished", PENDING),
    en: L("en", "English", "ltr", "zh-TW", "unpublished", "字典存在但未經人工核准；缺 31 key（S0 盤點），審核前不公開"),
    fr: L("fr", "Français", "ltr", "en", "unpublished", PENDING),
    de: L("de", "Deutsch", "ltr", "en", "unpublished", PENDING),
    ar: L("ar", "العربية", "rtl", "en", "unpublished", PENDING),
  }),
});

export function getLocale(registry: LocaleRegistry, code: unknown): LocaleSpec | undefined {
  return typeof code === "string" && Object.hasOwn(registry.locales, code) ? registry.locales[code] : undefined;
}

export function isPublicLocale(registry: LocaleRegistry, code: unknown): boolean {
  return getLocale(registry, code)?.publication === "public";
}

export function assertPublicLocale(registry: LocaleRegistry, code: unknown): LocaleSpec {
  const spec = getLocale(registry, code);
  if (!spec || spec.publication !== "public") throw new LocaleAccessError(`非公開或未知語系，拒絕對外提供：${String(code)}`);
  return spec;
}

/** 公開可選的語系（入口選單、hreflang 候選的上限；實際 hreflang 仍需頁面發布資格） */
export function publicLocales(registry: LocaleRegistry): LocaleSpec[] {
  return registry.order.map((c) => registry.locales[c]).filter((l) => l.publication === "public");
}

export class LocaleAccessError extends Error {
  readonly code = "LOCALE_FORBIDDEN";
}

/** 結構驗證：fallback 必須已知、不可自指、不可成環；dir 僅 ltr/rtl；order 與 locales 一致 */
export function validateRegistry(registry: LocaleRegistry): void {
  const codes = Object.keys(registry.locales);
  if (!getLocale(registry, registry.defaultLocale)) throw new Error(`defaultLocale 未登錄：${registry.defaultLocale}`);
  if (registry.locales[registry.defaultLocale].publication !== "public") throw new Error("defaultLocale 必須公開（站點基線）");
  if (new Set(registry.order).size !== registry.order.length) throw new Error("order 有重複");
  if (registry.order.length !== codes.length || !registry.order.every((c) => Object.hasOwn(registry.locales, c)))
    throw new Error("order 與 locales 不一致");
  for (const code of codes) {
    const l = registry.locales[code];
    if (l.code !== code) throw new Error(`code 不一致：${code}`);
    let canonical: string | undefined;
    try { canonical = Intl.getCanonicalLocales(l.bcp47)[0]; } catch { canonical = undefined; }
    if (canonical !== l.bcp47) throw new Error(`bcp47 無效或非正規形式：${code}→${l.bcp47}`);
    if (typeof l.endonym !== "string" || l.endonym.trim() === "") throw new Error(`endonym 不可為空：${code}`);
    if (l.dir !== "ltr" && l.dir !== "rtl") throw new Error(`無效 dir：${code}`);
    if (l.publication !== "public" && l.publication !== "unpublished") throw new Error(`無效 publication：${code}`);
    const seen = new Set<string>([code]);
    let cur = l.fallback;
    while (cur !== null) {
      if (cur === code || seen.has(cur)) throw new Error(`fallback 迴圈：${code}`);
      if (!Object.hasOwn(registry.locales, cur)) throw new Error(`fallback 未知：${code}→${cur}`);
      seen.add(cur);
      cur = registry.locales[cur].fallback;
    }
  }
}

/** 擴充：回傳新 registry（不可變、零頁面複製、零 DB 欄位）；新語系一律 unpublished */
export function addLocale(registry: LocaleRegistry, spec: Omit<LocaleSpec, "publication" | "note"> & { note?: string }): LocaleRegistry {
  if (Object.hasOwn(registry.locales, spec.code)) throw new Error(`locale 已存在：${spec.code}`);
  const next: LocaleRegistry = Object.freeze({
    defaultLocale: registry.defaultLocale,
    order: Object.freeze([...registry.order, spec.code]),
    locales: Object.freeze({ ...registry.locales, [spec.code]: Object.freeze({ code: spec.code, bcp47: spec.bcp47, endonym: spec.endonym, dir: spec.dir, fallback: spec.fallback, publication: "unpublished" as const, note: spec.note ?? PENDING }) }),
  });
  validateRegistry(next);
  return next;
}
