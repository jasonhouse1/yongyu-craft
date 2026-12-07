/**
 * K13 語言包存取控制（#63 S1；K13 §7）。全部 fail closed。
 * - session 必須由伺服器端已驗證的身分產生（沿用既有 server auth），不可用 client 布林或 mock cookie。
 * - admin/member pack 不得經匿名路徑、公開 CDN 或公開快取取得；cacheKey 含 access/scope/locale/revision/hash，不跨 scope 共用。
 */
import { assertPublicLocale, getLocale, LocaleAccessError, type LocaleRegistry } from "./registry";
import { SCOPE_ACCESS, type Scope, type VerifiedPack } from "./manifest";

export interface ServerSession {
  /** 只接受布林 true；"true"/1/"yes" 皆不算 */
  readonly authenticated: boolean;
  readonly role?: "member" | "admin" | "staff";
}

export interface SelectedPack {
  readonly pack: VerifiedPack;
  readonly cacheKey: string;
  /** private＝不得放進公開 bundle/CDN/共享快取 */
  readonly private: boolean;
}

export function selectPack(
  packs: Readonly<Record<string, VerifiedPack>>,
  scope: Scope,
  locale: string,
  session: ServerSession | null | undefined,
  registry: LocaleRegistry,
): SelectedPack {
  if (!Object.hasOwn(SCOPE_ACCESS, scope)) throw new LocaleAccessError(`未知 scope，fail closed：${String(scope)}`);
  if (!getLocale(registry, locale)) throw new LocaleAccessError(`未知 locale，fail closed：${locale}`);
  if (scope !== "admin") assertPublicLocale(registry, locale); // 未公開語系的 public/member pack 不外流
  const key = `${scope}|${locale}`;
  const pack = Object.hasOwn(packs, key) ? packs[key] : undefined;
  if (!pack) throw new LocaleAccessError(`pack 不存在：${key}`);
  const m = pack.manifest;
  if (m.status !== "published") throw new LocaleAccessError("pack 未發布，fail closed");
  if (m.scope !== scope || m.locale !== locale) throw new LocaleAccessError("pack scope/locale 不符，fail closed");
  if (m.access !== SCOPE_ACCESS[scope]) throw new LocaleAccessError(`pack 權限降級/不符（${scope} 須 ${SCOPE_ACCESS[scope]}）`);
  const authed = !!session && session.authenticated === true;
  const role = authed ? session!.role : undefined;
  if (m.access === "admin" && !(role === "admin" || role === "staff")) throw new LocaleAccessError("FORBIDDEN：非管理者不得讀 admin pack");
  if (m.access === "member" && !authed) throw new LocaleAccessError("FORBIDDEN：未登入不得讀 member pack");
  return Object.freeze({
    pack,
    cacheKey: `${m.access}|${scope}|${locale}|r${m.revision}|${m.contentHash}`,
    private: m.access !== "anonymous",
  });
}
