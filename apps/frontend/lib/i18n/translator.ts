/**
 * K13 runtime 翻譯器（#63 S1；#64 R01/R03 修正）。
 * - typed semantic key：MessageKey 由站點基線字典（messages/zh.json）推導；拼錯 key 在型別檢查即失敗。
 * - @internal：只收「同一 authority 發出」的 public pack（執行時品牌、locale/scope 與 map key 一致）；preview／私有一律 BLOCKED。
 *   應用程式碼不得直接匯入本模組（boundary 測試守住），請用 server/loader.ts（唯一受控載入點）。
 * - 請求語系必須有自己的已驗證 pack（#64 R2-02：公開但無 pack 的語系不得整頁回退基線）。
 * - 回退鏈只經過「公開且有已驗證 pack」的語系，最終回到基線；回退結果標記 fallback/mixedLanguage。
 * - 敏感 key（中央私有清單，isSensitiveKey 查詢，呼叫端無法替換或修改）：非基線語系缺自己的譯文時 resolve 直接拒絕，不以回退頂替。
 * - 頁面發布資格 pageCanPublish：語系公開 ≠ 頁面可發布；頁面用到的每個 key 都要有該語系自己的已驗證譯文，
 *   才可列入 hreflang/sitemap。未達者一律封鎖。
 * - 訪客請求不呼叫 AI；本模組只讀已驗證、不可變的 pack。
 */
import type zhSource from "../../messages/zh.json";
import { assertPublicLocale, getLocale, isPublicLocale, LocaleAccessError, type LocaleRegistry } from "./registry";
import type { Messages, VerifiedPack } from "./manifest";
import type { PackGuard } from "./access";
import { formatText, type Params } from "./message";
import { isSensitiveKey } from "./packs";

type Leaves<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];

/** 站點基線字典的所有 key（typed semantic key） */
export type MessageKey = Leaves<typeof zhSource>;

export interface Resolved {
  readonly text: string;
  readonly usedLocale: string;
  readonly dir: "ltr" | "rtl";
  readonly fallback: boolean;
  readonly mixedLanguage: boolean;
}

export class SensitiveFallbackError extends LocaleAccessError {}

export const PREVIEW_BLOCKED = "BLOCKED：預覽（含未審語系）需伺服器端可信權限，尚未授權，fail closed";

export function lookup(messages: Messages, key: string): string | undefined {
  let cur: string | Messages | undefined = messages;
  for (const part of key.split(".")) {
    if (!cur || typeof cur === "string" || !Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return typeof cur === "string" ? cur : undefined;
}

export interface TranslatorOptions {
  readonly registry: LocaleRegistry;
  /** locale → 已驗證 public pack */
  readonly packs: Readonly<Record<string, unknown>>;
  readonly locale: string;
  /** 只接受 "public"；其他值（含 "preview"）一律 BLOCKED */
  readonly mode?: string;
}

function checkedPacks(isPack: PackGuard, registry: LocaleRegistry, packs: Readonly<Record<string, unknown>>): Record<string, VerifiedPack> {
  const out: Record<string, VerifiedPack> = {};
  for (const [code, p] of Object.entries(packs)) {
    if (!isPack(p)) throw new LocaleAccessError(`pack 非本 authority 發出（疑似偽造）：${code}`);
    if (p.manifest.locale !== code) throw new LocaleAccessError(`pack locale 與 key 不符：${code}`);
    if (p.manifest.scope !== "public") throw new LocaleAccessError(`公開 translator 不收非 public pack：${code}`);
    if (!isPublicLocale(registry, code)) continue; // 非公開語系的 pack 不參與（不外流、不回退）
    out[code] = p;
  }
  return out;
}

export function createTranslatorWith(isPack: PackGuard, opts: TranslatorOptions) {
  const { registry, locale } = opts;
  if ((opts.mode ?? "public") !== "public") throw new LocaleAccessError(PREVIEW_BLOCKED);
  if (!getLocale(registry, locale)) throw new LocaleAccessError(`未知 locale：${locale}`);
  assertPublicLocale(registry, locale);
  const packs = checkedPacks(isPack, registry, opts.packs);
  const base = registry.defaultLocale;
  const basePack = packs[base];
  if (!basePack) throw new LocaleAccessError(`缺站點基線 pack：${base}`);
  if (!Object.hasOwn(packs, locale)) throw new LocaleAccessError(`請求語系沒有自己的已驗證 pack，不得整頁回退：${locale}`);

  const resolve = (key: MessageKey, params?: Params): Resolved => {
    const seen = new Set<string>();
    let cur: string | null = locale;
    while (cur !== null) {
      if (seen.has(cur)) throw new LocaleAccessError(`fallback 迴圈：${cur}`);
      seen.add(cur);
      const spec = getLocale(registry, cur);
      if (!spec) throw new LocaleAccessError(`未知 locale：${cur}`);
      const pack = Object.hasOwn(packs, cur) ? packs[cur] : undefined;
      const tmpl = pack ? lookup(pack.messages, key) : undefined;
      if (tmpl !== undefined) {
        if (cur !== locale && isSensitiveKey(key)) throw new SensitiveFallbackError(`敏感文字缺 ${locale} 譯文，不得以 ${cur} 回退：${key}`);
        return { text: formatText(tmpl, params, cur), usedLocale: cur, dir: spec.dir, fallback: cur !== locale, mixedLanguage: cur !== locale };
      }
      cur = spec.fallback;
    }
    const tmpl = lookup(basePack.messages, key);
    if (tmpl === undefined) throw new LocaleAccessError(`未知 key（基線字典無此 key）：${key}`);
    if (base !== locale && isSensitiveKey(key)) throw new SensitiveFallbackError(`敏感文字缺 ${locale} 譯文，不得以基線回退：${key}`);
    return { text: formatText(tmpl, params, base), usedLocale: base, dir: registry.locales[base].dir, fallback: base !== locale, mixedLanguage: base !== locale };
  };

  return {
    locale,
    dir: registry.locales[locale].dir,
    t: (key: MessageKey, params?: Params): string => resolve(key, params).text,
    resolve,
  };
}

export interface PagePublication {
  readonly blocked: boolean;
  /** 該語系 pack 缺的 key（全部） */
  readonly missing: readonly string[];
  /** 其中屬於中央敏感清單的 key */
  readonly sensitiveMissing: readonly string[];
  readonly reason?: string;
}

/**
 * 頁面發布資格（K13 F02；#64 R03）：與「語系是否公開」分離。
 * 只有在該語系有已驗證 public pack，且頁面每個 key 都有該語系自己的譯文時才可發布／列入 hreflang/sitemap。
 */
export function pageCanPublishWith(isPack: PackGuard, registry: LocaleRegistry, packs: Readonly<Record<string, unknown>>, locale: string, keysOnPage: readonly MessageKey[]): PagePublication {
  assertPublicLocale(registry, locale);
  if (!keysOnPage.length) return { blocked: true, missing: [], sensitiveMissing: [], reason: "頁面未宣告任何 key，無法證明可發布" };
  const pack = Object.hasOwn(packs, locale) ? packs[locale] : undefined;
  if (!isPack(pack) || pack.manifest.locale !== locale || pack.manifest.scope !== "public" || pack.manifest.status !== "published") {
    return { blocked: true, missing: [...keysOnPage], sensitiveMissing: keysOnPage.filter((k) => isSensitiveKey(k)), reason: "無已驗證的 public pack" };
  }
  const missing = keysOnPage.filter((k) => lookup(pack.messages, k) === undefined);
  return { blocked: missing.length > 0, missing, sensitiveMissing: missing.filter((k) => isSensitiveKey(k)) };
}

/** 頁面實際可列入 hreflang/sitemap 的語系（依每個語系的 pageCanPublish 結果；不以 registry 公開為準） */
export function seoLocalesForPageWith(isPack: PackGuard, registry: LocaleRegistry, packs: Readonly<Record<string, unknown>>, keysOnPage: readonly MessageKey[]): string[] {
  return registry.order.filter((c) => isPublicLocale(registry, c) && !pageCanPublishWith(isPack, registry, packs, c, keysOnPage).blocked);
}
