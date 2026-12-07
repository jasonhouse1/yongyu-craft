/**
 * K13 runtime 翻譯器（#63 S1；K13 §5）。
 * - typed semantic key：MessageKey 由來源字典（messages/zh.json，站點基線）推導；拼錯 key 在型別檢查即失敗。
 * - public 模式：請求語系必須公開；回退鏈只經過「公開且有已驗證 pack」的語系；最終回到 bundled 基線（defaultLocale）。
 *   回退結果標記 fallback/mixedLanguage，不冒充「已翻譯」。
 * - 敏感 key（交易／法律／安全）在非基線語系缺譯 → pageCanPublish 阻擋該頁發布，不以回退頂替。
 * - 訪客請求不呼叫 AI；本模組只讀已驗證、不可變的 pack。
 */
import type zhSource from "../../messages/zh.json";
import { assertPublicLocale, getLocale, isPublicLocale, LocaleAccessError, type LocaleRegistry } from "./registry";
import type { Messages, VerifiedPack } from "./manifest";
import { formatText, type Params } from "./message";

type Leaves<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];

/** 站點基線字典的所有 key（typed semantic key） */
export type MessageKey = Leaves<typeof zhSource>;

export type Mode = "public" | "preview";

export interface Resolved {
  readonly text: string;
  readonly usedLocale: string;
  readonly dir: "ltr" | "rtl";
  readonly fallback: boolean;
  readonly mixedLanguage: boolean;
}

function lookup(messages: Messages, key: string): string | undefined {
  let cur: string | Messages | undefined = messages;
  for (const part of key.split(".")) {
    if (!cur || typeof cur === "string" || !Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return typeof cur === "string" ? cur : undefined;
}

export interface TranslatorOptions {
  readonly registry: LocaleRegistry;
  /** locale → 已驗證 pack（同一 scope） */
  readonly packs: Readonly<Record<string, VerifiedPack>>;
  readonly locale: string;
  readonly mode?: Mode;
}

export function createTranslator(opts: TranslatorOptions) {
  const { registry, packs, locale } = opts;
  const mode = opts.mode ?? "public";
  if (mode !== "public" && mode !== "preview") throw new LocaleAccessError(`未知 mode：${String(mode)}`);
  if (!getLocale(registry, locale)) throw new LocaleAccessError(`未知 locale：${locale}`);
  if (mode === "public") assertPublicLocale(registry, locale);
  const base = registry.defaultLocale;
  const basePack = packs[base];
  if (!basePack) throw new LocaleAccessError(`缺站點基線 pack：${base}`);

  const resolve = (key: MessageKey, params?: Params): Resolved => {
    const seen = new Set<string>();
    let cur: string | null = locale;
    while (cur !== null) {
      if (seen.has(cur)) throw new LocaleAccessError(`fallback 迴圈：${cur}`);
      seen.add(cur);
      const spec = getLocale(registry, cur);
      if (!spec) throw new LocaleAccessError(`未知 locale：${cur}`);
      const eligible = mode === "preview" || isPublicLocale(registry, cur);
      const pack = eligible && Object.hasOwn(packs, cur) ? packs[cur] : undefined;
      const tmpl = pack ? lookup(pack.messages, key) : undefined;
      if (tmpl !== undefined) {
        return { text: formatText(tmpl, params, cur), usedLocale: cur, dir: spec.dir, fallback: cur !== locale, mixedLanguage: cur !== locale };
      }
      cur = spec.fallback;
    }
    const tmpl = lookup(basePack.messages, key);
    if (tmpl === undefined) throw new LocaleAccessError(`未知 key（基線字典無此 key）：${key}`);
    return { text: formatText(tmpl, params, base), usedLocale: base, dir: registry.locales[base].dir, fallback: base !== locale, mixedLanguage: base !== locale };
  };

  return {
    locale,
    dir: registry.locales[locale].dir,
    t: (key: MessageKey, params?: Params): string => resolve(key, params).text,
    resolve,
  };
}

/**
 * 頁面發布資格（K13 F02）：語系須公開；頁面用到的敏感 key 在該語系必須有自己的已驗證譯文（回退不算）。
 */
export function pageCanPublish(
  registry: LocaleRegistry,
  packs: Readonly<Record<string, VerifiedPack>>,
  locale: string,
  keysOnPage: readonly MessageKey[],
  sensitiveKeys: ReadonlySet<string>,
): { blocked: boolean; missing: string[] } {
  assertPublicLocale(registry, locale);
  const pack = Object.hasOwn(packs, locale) ? packs[locale] : undefined;
  const missing = keysOnPage.filter((k) => sensitiveKeys.has(k) && (!pack || lookup(pack.messages, k) === undefined));
  return { blocked: missing.length > 0, missing };
}
