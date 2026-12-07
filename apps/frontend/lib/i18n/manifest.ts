/**
 * K13 語言包 manifest 與核准證據（#63 S1）。
 * - 每個 pack＝不可變 manifest（schema/locale/scope/namespace/revision/contentHash/status/access）＋內容。
 * - contentHash＝canonical JSON 的 SHA-256；核准證據必須綁定「同一 revision＋同一 hash」，內容一改即失效。
 * - 可信審核人：只有登錄中、kind=human、active=true 的人；AI／匯入／未知身分一律不算。
 * - zh-TW 為既有公開基線：以 kind="baseline" 證據標示「原站既有內容」，不冒充人工翻譯核准；只允許用於 defaultLocale。
 */
import type { LocaleRegistry } from "./registry";

export type Scope = "public" | "member" | "admin";
export type Access = "anonymous" | "member" | "admin";
export type PackStatus = "draft" | "reviewed" | "published" | "stale";

export const SCOPE_ACCESS: Readonly<Record<Scope, Access>> = Object.freeze({ public: "anonymous", member: "member", admin: "admin" });
const KNOWN_STATUS: ReadonlySet<string> = new Set(["draft", "reviewed", "published", "stale"]);

export type Messages = { readonly [k: string]: string | Messages };

export interface ApprovalEvidence {
  readonly kind: "human" | "baseline";
  readonly reviewerId: string;
  readonly at: string;
  readonly revision: number;
  readonly contentHash: string;
}

export interface PackManifest {
  readonly schema: 1;
  readonly locale: string;
  readonly scope: Scope;
  readonly namespace: string;
  readonly revision: number;
  readonly contentHash: string;
  readonly status: PackStatus;
  readonly access: Access;
  readonly approval?: ApprovalEvidence;
}

export interface Reviewer { readonly kind: "human" | "ai" | "import"; readonly active: boolean }
export type ReviewerRegistry = Readonly<Record<string, Reviewer>>;

export interface VerifiedPack {
  readonly manifest: PackManifest;
  readonly messages: Messages;
}

export class PackRejectedError extends Error {
  readonly code = "PACK_REJECTED";
}

/** 依 key 排序的 canonical JSON（雜湊穩定、與 key 寫入順序無關） */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

/** SHA-256（Web Crypto；Node 與瀏覽器皆有）→ "sha256-<hex>" */
export async function contentHash(messages: Messages): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(messages));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return "sha256-" + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function isTrustedReviewer(reviewers: ReviewerRegistry | undefined, id: unknown): boolean {
  if (!reviewers || typeof reviewers !== "object") throw new PackRejectedError("缺可信審核人名冊，fail closed");
  const r = typeof id === "string" && Object.hasOwn(reviewers, id) ? reviewers[id] : undefined;
  return !!r && r.kind === "human" && r.active === true;
}

const deepFreeze = <T>(o: T): T => {
  if (o && typeof o === "object" && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
};

function assertMessagesShape(m: unknown, path = ""): asserts m is Messages {
  if (!m || typeof m !== "object" || Array.isArray(m)) throw new PackRejectedError(`語言包內容須為物件：${path || "(root)"}`);
  for (const [k, v] of Object.entries(m)) {
    if (typeof v === "string") continue;
    assertMessagesShape(v, path ? `${path}.${k}` : k);
  }
}

/**
 * 驗證並凍結語言包；任何不符一律拒絕（fail closed）。
 * 公開可用＝status published ＋ 證據綁定本 revision/hash ＋（human 可信審核人｜baseline 且為 defaultLocale）。
 */
export async function verifyPack(
  manifest: PackManifest,
  messages: unknown,
  ctx: { registry: LocaleRegistry; reviewers: ReviewerRegistry },
): Promise<VerifiedPack> {
  if (!manifest || manifest.schema !== 1) throw new PackRejectedError("manifest 缺或 schema 不符");
  if (!Object.hasOwn(ctx.registry.locales, manifest.locale)) throw new PackRejectedError(`未知 locale：${manifest.locale}`);
  if (!Object.hasOwn(SCOPE_ACCESS, manifest.scope)) throw new PackRejectedError(`未知 scope：${String(manifest.scope)}`);
  if (manifest.access !== SCOPE_ACCESS[manifest.scope]) throw new PackRejectedError(`access 與 scope 不符（${manifest.scope} 須 ${SCOPE_ACCESS[manifest.scope]}）`);
  if (!KNOWN_STATUS.has(manifest.status)) throw new PackRejectedError(`未知狀態：${String(manifest.status)}`);
  if (manifest.status !== "published") throw new PackRejectedError(`未發布 pack 不可載入：${manifest.status}`);
  if (!Number.isInteger(manifest.revision) || manifest.revision < 1) throw new PackRejectedError("revision 須為正整數");
  if (typeof manifest.namespace !== "string" || !/^[a-z][a-z0-9-]*$/.test(manifest.namespace)) throw new PackRejectedError("namespace 無效");
  assertMessagesShape(messages);
  const actual = await contentHash(messages);
  if (actual !== manifest.contentHash) throw new PackRejectedError(`內容雜湊不符（manifest ${manifest.contentHash}，實際 ${actual}）`);
  const a = manifest.approval;
  if (!a) throw new PackRejectedError("缺核准證據");
  if (a.revision !== manifest.revision || a.contentHash !== manifest.contentHash) throw new PackRejectedError("核准證據未綁定本 revision/hash");
  if (typeof a.at !== "string" || Number.isNaN(Date.parse(a.at))) throw new PackRejectedError("核准時間無效");
  if (a.kind === "baseline") {
    if (manifest.locale !== ctx.registry.defaultLocale) throw new PackRejectedError("baseline 證據只限站點基線語系");
  } else if (a.kind !== "human" || !isTrustedReviewer(ctx.reviewers, a.reviewerId)) {
    throw new PackRejectedError("須可信人工審核人核准（AI／匯入／未知／停用身分不得核准）");
  }
  return deepFreeze({ manifest: { ...manifest, approval: { ...a } }, messages: structuredClone(messages) });
}
