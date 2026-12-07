/**
 * K13 唯一受控載入點（#64 R01）。server-only：不會進入 client bundle。
 * - 內容與 manifest 只從本地受信任來源讀取（messages/*.json、packs.ts 的 manifest 與發布紀錄），呼叫端不能注入 pack 或核准。
 * - 先驗基線（zh-TW），再以基線驗其他公開語系；draft／未公開／驗證失敗者不載入（記入 excluded 供診斷，不外流內容）。
 * - 對外只回傳：public translator、公開入口 DTO（code/endonym/dir）、頁面 SEO 語系。
 * - member／admin 私有 pack 與預覽：BLOCKED（需後端身分驗證端點，未授權）。
 */
import "server-only";
import zhSite from "../../../messages/zh.json";
import enSite from "../../../messages/en.json";
import { LOCALE_REGISTRY, isPublicLocale } from "../registry";
import type { VerifiedPack } from "../manifest";
import { PACK_MANIFESTS, PUBLICATION_RECORDS, REVIEWERS } from "../packs";
import { PRIVATE_SCOPE_BLOCKED } from "../access";
import { createAuthority } from "../authority";
import { PAGE_KEYS, type PageId } from "../pages";

/** 正式 authority：固定本地來源，模組私有、不 export（#64 R2-01） */
const OFFICIAL = createAuthority({ registry: LOCALE_REGISTRY, reviewers: REVIEWERS, publications: PUBLICATION_RECORDS });

/** 本地內容來源（key 與 PACK_MANIFESTS 對應） */
const SOURCES: Readonly<Record<string, unknown>> = Object.freeze({ "public|zh-TW": zhSite, "public|en": enSite });

export interface PublicLocaleOption { readonly code: string; readonly endonym: string; readonly dir: "ltr" | "rtl" }

interface Loaded { readonly packs: Readonly<Record<string, VerifiedPack>>; readonly excluded: readonly { key: string; reason: string }[] }

let loading: Promise<Loaded> | null = null;

async function load(): Promise<Loaded> {
  const registry = LOCALE_REGISTRY;
  const baseKey = `public|${registry.defaultLocale}`;
  const base = await OFFICIAL.verify(PACK_MANIFESTS[baseKey], SOURCES[baseKey]); // 基線失敗＝整體失敗（不降級為未驗證內容）
  const packs: Record<string, VerifiedPack> = { [registry.defaultLocale]: base };
  const excluded: { key: string; reason: string }[] = [];
  for (const [key, manifest] of Object.entries(PACK_MANIFESTS)) {
    if (key === baseKey) continue;
    if (manifest.scope !== "public") { excluded.push({ key, reason: "非 public scope（私有載入 BLOCKED）" }); continue; }
    if (!isPublicLocale(registry, manifest.locale)) { excluded.push({ key, reason: "語系未公開" }); continue; }
    if (!Object.hasOwn(SOURCES, key)) { excluded.push({ key, reason: "無本地內容來源" }); continue; }
    try {
      packs[manifest.locale] = await OFFICIAL.verify(manifest, SOURCES[key], base);
    } catch (e) {
      excluded.push({ key, reason: (e as Error).message });
    }
  }
  return Object.freeze({ packs: Object.freeze(packs), excluded: Object.freeze(excluded) });
}

function loaded(): Promise<Loaded> {
  loading ??= load().catch((e) => { loading = null; throw e; });
  return loading;
}

/** 公開 translator：請求語系必須公開「且」有自己的已驗證 pack（無 pack 不得整頁回退基線） */
export async function getPublicTranslator(locale: string) {
  const { packs } = await loaded();
  return OFFICIAL.createTranslator({ packs, locale });
}

/** 語言入口用的公開 DTO：只含「公開且有已驗證 pack」的語系 */
export async function getPublicLocaleOptions(): Promise<PublicLocaleOption[]> {
  const { packs } = await loaded();
  return LOCALE_REGISTRY.order
    .filter((c) => isPublicLocale(LOCALE_REGISTRY, c) && Object.hasOwn(packs, c))
    .map((c) => { const l = LOCALE_REGISTRY.locales[c]; return { code: l.code, endonym: l.endonym, dir: l.dir }; });
}

/**
 * 頁面可列入 hreflang/sitemap 的語系：key 需求取自固定登錄 PAGE_KEYS（不收呼叫端傳入的 key 子集）。
 * 這只是字典層的必要條件，不是完整發布證據；非 zh 開通前仍需受信任頁面發布清單（見 pages.ts）。
 */
export async function getPageSeoLocales(page: PageId): Promise<string[]> {
  if (!Object.hasOwn(PAGE_KEYS, page)) throw new Error(`未登錄的頁面：${String(page)}`);
  const { packs } = await loaded();
  return OFFICIAL.seoLocalesForPage(packs, PAGE_KEYS[page]);
}

/** 診斷（伺服器端／測試）：哪些 pack 未載入及原因；不含內容 */
export async function getLoadReport(): Promise<{ loaded: string[]; excluded: readonly { key: string; reason: string }[] }> {
  const l = await loaded();
  return { loaded: Object.keys(l.packs), excluded: l.excluded };
}

export function getPrivateTranslator(): never {
  throw new Error(PRIVATE_SCOPE_BLOCKED);
}
