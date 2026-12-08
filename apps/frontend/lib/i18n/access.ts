/**
 * K13 語言包存取控制（#63 S1；#64 R01 修正）。全部 fail closed。
 * - @internal：應用程式碼不得直接匯入（tests/i18n/boundary.test.ts 守住），只經 authority／server/loader 使用。
 * - 只接受「該 authority 發出」（帶執行時品牌）的 pack；同形偽造物件、錯 key、錯 scope/locale 一律拒。
 * - 所有 scope 都必須是公開語系（未審語系的私有預覽需另立可信權限，現為 BLOCKED）。
 * - member／admin 私有 pack：需要「伺服器端已驗證身分」，但後端驗證端點尚未授權建立 →
 *   現在一律 BLOCKED（不以 cookie 存在、client 布林或 mock 身分頂替）。角色政策（member/admin/staff）待 H 核定，預設 deny。
 * - cacheKey 含 access/scope/locale/revision/hash，不跨 scope 共用。
 */
import { assertPublicLocale, getLocale, LocaleAccessError, type LocaleRegistry } from "./registry";
import { SCOPE_ACCESS, type Scope, type VerifiedPack } from "./manifest";

/** authority 的信任品牌判定（只有該 authority 發出的 pack 為 true） */
export type PackGuard = (x: unknown) => x is VerifiedPack;

export interface SelectedPack {
  readonly pack: VerifiedPack;
  readonly cacheKey: string;
  /** private＝不得放進公開 bundle/CDN/共享快取 */
  readonly private: boolean;
}

export const PRIVATE_SCOPE_BLOCKED = "BLOCKED：member/admin 語言包需伺服器端身分驗證端點（後端 API 未授權），fail closed";

export function selectPackWith(isPack: PackGuard, packs: Readonly<Record<string, unknown>>, scope: Scope, locale: string, registry: LocaleRegistry): SelectedPack {
  if (typeof scope !== "string" || !Object.hasOwn(SCOPE_ACCESS, scope)) throw new LocaleAccessError(`未知 scope，fail closed：${String(scope)}`);
  if (!getLocale(registry, locale)) throw new LocaleAccessError(`未知 locale，fail closed：${locale}`);
  assertPublicLocale(registry, locale);
  if (scope !== "public") throw new LocaleAccessError(PRIVATE_SCOPE_BLOCKED);
  const key = `${scope}|${locale}`;
  const pack = Object.hasOwn(packs, key) ? packs[key] : undefined;
  if (!pack) throw new LocaleAccessError(`pack 不存在：${key}`);
  if (!isPack(pack)) throw new LocaleAccessError("pack 非本 authority 發出（疑似偽造），fail closed");
  const m = pack.manifest;
  if (m.status !== "published") throw new LocaleAccessError("pack 未發布，fail closed");
  if (m.scope !== scope || m.locale !== locale) throw new LocaleAccessError("pack scope/locale 與請求不符，fail closed");
  if (m.access !== SCOPE_ACCESS[scope]) throw new LocaleAccessError(`pack 權限不符（${scope} 須 ${SCOPE_ACCESS[scope]}）`);
  return Object.freeze({ pack, cacheKey: `${m.access}|${scope}|${locale}|${m.namespace}|r${m.revision}|${m.contentHash}`, private: false });
}
