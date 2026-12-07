/**
 * K13 語言包 manifest 與核准證據（#63 S1；#64 R02 修正）。
 *
 * - manifest 只描述 pack（locale/scope/namespace/revision/contentHash/status/access），**不含核准**。
 * - 核准來自「受信任發布紀錄」（PublicationRecord，本地固定來源 packs.ts，經 PR 審查），不信任 pack 自述的 reviewerId。
 *   紀錄必須完整綁定 locale＋scope＋namespace＋revision＋contentHash；非基線語系另綁 sourceHash（翻譯所依據的基線內容），
 *   基線一改 → sourceHash 不符 → 譯文視為過期而拒絕。
 * - baseline 紀錄＝「原站既有內容」，只限 defaultLocale 的 public scope；不能自行簽發（只認受信任紀錄）。
 * - 先同步取「純 JSON 快照」（拒絕 accessor／非一般物件／空字串），再對快照雜湊、以同一快照凍結並回傳（無 TOCTOU）。
 * - 通過驗證的 pack 帶執行時品牌（模組私有 WeakSet）；同形的手造物件不會被 access／translator 接受。
 * - 遠端簽章／CAS／DB 屬 H（未授權），此處為本地版本。
 */
import type { LocaleRegistry } from "./registry";
import { parseMessage, sameParams } from "./message";

export type Scope = "public" | "member" | "admin";
export type Access = "anonymous" | "member" | "admin";
export type PackStatus = "draft" | "reviewed" | "published" | "stale";

export const SCOPE_ACCESS: Readonly<Record<Scope, Access>> = Object.freeze({ public: "anonymous", member: "member", admin: "admin" });
const KNOWN_STATUS: ReadonlySet<string> = new Set(["draft", "reviewed", "published", "stale"]);
const HASH = /^sha256-[0-9a-f]{64}$/;
const NAMESPACE = /^[a-z][a-z0-9-]{0,39}$/;

export type Messages = { readonly [k: string]: string | Messages };

export interface PackManifest {
  readonly schema: 1;
  readonly locale: string;
  readonly scope: Scope;
  readonly namespace: string;
  readonly revision: number;
  readonly contentHash: string;
  readonly status: PackStatus;
  readonly access: Access;
}

/** 受信任發布紀錄（本地固定來源；不是 pack 自述） */
export interface PublicationRecord {
  readonly kind: "human" | "baseline";
  readonly reviewerId: string;
  readonly at: string;
  readonly locale: string;
  readonly scope: Scope;
  readonly namespace: string;
  readonly revision: number;
  readonly contentHash: string;
  /** 非基線語系：翻譯所依據的基線 pack contentHash；基線為 null */
  readonly sourceHash: string | null;
}

export interface Reviewer { readonly kind: "human" | "ai" | "import"; readonly active: boolean }
export type ReviewerRegistry = Readonly<Record<string, Reviewer>>;

export interface TrustContext {
  readonly registry: LocaleRegistry;
  readonly reviewers: ReviewerRegistry;
  readonly publications: readonly PublicationRecord[];
  /** 非基線語系必填：同 scope/namespace、已驗證的基線 pack */
  readonly source?: VerifiedPack;
}

export interface VerifiedPack {
  readonly manifest: PackManifest;
  readonly messages: Messages;
  readonly approval: PublicationRecord;
}

export class PackRejectedError extends Error {
  readonly code = "PACK_REJECTED";
}

const verified = new WeakSet<object>();
/** 只有 verifyPack 產生的物件為 true（同形偽造物件為 false） */
export function isVerifiedPack(x: unknown): x is VerifiedPack {
  return typeof x === "object" && x !== null && verified.has(x);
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

const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/** 同步取純 JSON 快照：只允許一般物件與非空字串；拒絕 accessor、symbol key、其他型別 */
export function snapshotMessages(input: unknown, path = ""): Messages {
  if (!isPlainObject(input)) throw new PackRejectedError(`語言包內容須為一般物件：${path || "(root)"}`);
  if (Object.getOwnPropertySymbols(input).length) throw new PackRejectedError(`不允許 symbol key：${path || "(root)"}`);
  const out: Record<string, string | Messages> = {};
  for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(input))) {
    const at = path ? `${path}.${k}` : k;
    if (!("value" in d)) throw new PackRejectedError(`不允許 accessor：${at}`);
    if (!d.enumerable) continue;
    if (k === "__proto__" || k.includes(".")) throw new PackRejectedError(`key 名稱無效：${at}`);
    const v = d.value;
    if (typeof v === "string") {
      if (v.trim() === "") throw new PackRejectedError(`空字串不算完成：${at}`);
      out[k] = v;
    } else {
      out[k] = snapshotMessages(v, at);
    }
  }
  return out;
}

function snapshotManifest(m: unknown): PackManifest {
  if (!isPlainObject(m)) throw new PackRejectedError("manifest 須為一般物件");
  const f = (k: string) => { const d = Object.getOwnPropertyDescriptor(m, k); if (d && !("value" in d)) throw new PackRejectedError(`manifest 不允許 accessor：${k}`); return d?.value; };
  return { schema: f("schema"), locale: f("locale"), scope: f("scope"), namespace: f("namespace"), revision: f("revision"), contentHash: f("contentHash"), status: f("status"), access: f("access") } as PackManifest;
}

function leaves(m: Messages, p = ""): [string, string][] {
  return Object.entries(m).flatMap(([k, v]) => (typeof v === "string" ? [[p + k, v] as [string, string]] : leaves(v, `${p}${k}.`)));
}

const deepFreeze = <T>(o: T): T => {
  if (o && typeof o === "object" && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
};

/**
 * 驗證並凍結語言包；任何不符一律拒絕（fail closed）。
 * 可用＝manifest 合法＋published＋內容雜湊相符＋存在完整綁定的受信任發布紀錄
 *        （human：可信人類審核人；baseline：限 defaultLocale 的 public）
 *        ＋非基線語系：sourceHash＝目前基線、key 皆存在於基線、參數集合與型別一致。
 */
export async function verifyPack(manifestInput: PackManifest, messagesInput: unknown, ctx: TrustContext): Promise<VerifiedPack> {
  // 1) 同步快照（await 之前完成，呼叫端之後再改原物件不影響）
  const manifest = snapshotManifest(manifestInput);
  const messages = snapshotMessages(messagesInput);
  const { registry } = ctx;
  // 2) manifest 欄位
  if (manifest.schema !== 1) throw new PackRejectedError("manifest schema 不符");
  if (typeof manifest.locale !== "string" || !Object.hasOwn(registry.locales, manifest.locale)) throw new PackRejectedError(`未知 locale：${String(manifest.locale)}`);
  if (typeof manifest.scope !== "string" || !Object.hasOwn(SCOPE_ACCESS, manifest.scope)) throw new PackRejectedError(`未知 scope：${String(manifest.scope)}`);
  if (manifest.access !== SCOPE_ACCESS[manifest.scope]) throw new PackRejectedError(`access 與 scope 不符（${manifest.scope} 須 ${SCOPE_ACCESS[manifest.scope]}）`);
  if (typeof manifest.status !== "string" || !KNOWN_STATUS.has(manifest.status)) throw new PackRejectedError(`未知狀態：${String(manifest.status)}`);
  if (manifest.status !== "published") throw new PackRejectedError(`未發布 pack 不可載入：${manifest.status}`);
  if (!Number.isSafeInteger(manifest.revision) || manifest.revision < 1) throw new PackRejectedError("revision 須為正的安全整數");
  if (typeof manifest.namespace !== "string" || !NAMESPACE.test(manifest.namespace)) throw new PackRejectedError("namespace 無效");
  if (typeof manifest.contentHash !== "string" || !HASH.test(manifest.contentHash)) throw new PackRejectedError("contentHash 格式無效");
  // 3) 對快照雜湊
  const actual = await contentHash(messages);
  if (actual !== manifest.contentHash) throw new PackRejectedError(`內容雜湊不符（manifest ${manifest.contentHash}，實際 ${actual}）`);
  // 4) 受信任發布紀錄（完整身分綁定）
  const isBase = manifest.locale === registry.defaultLocale;
  const candidates = ctx.publications.filter((r) => r.locale === manifest.locale && r.scope === manifest.scope && r.namespace === manifest.namespace
    && r.revision === manifest.revision && r.contentHash === manifest.contentHash);
  if (!candidates.length) throw new PackRejectedError("無完整綁定的受信任發布紀錄（locale/scope/namespace/revision/hash）");
  let source: VerifiedPack | undefined;
  if (!isBase) {
    source = ctx.source;
    if (!isVerifiedPack(source)) throw new PackRejectedError("非基線語系須附已驗證的基線 pack");
    if (source.manifest.locale !== registry.defaultLocale || source.manifest.scope !== manifest.scope || source.manifest.namespace !== manifest.namespace)
      throw new PackRejectedError("基線 pack 的 locale/scope/namespace 不符");
  }
  const record = candidates.find((r) => {
    if (typeof r.at !== "string" || Number.isNaN(Date.parse(r.at))) return false;
    if (r.kind === "baseline") return isBase && manifest.scope === "public" && r.sourceHash === null;
    if (r.kind !== "human" || !isTrustedReviewer(ctx.reviewers, r.reviewerId)) return false;
    return isBase ? r.sourceHash === null : r.sourceHash === source!.manifest.contentHash;
  });
  if (!record) {
    if (!isBase && candidates.some((r) => r.kind === "human" && r.sourceHash !== source!.manifest.contentHash)) throw new PackRejectedError("譯文已過期（sourceHash 與目前基線不符）");
    throw new PackRejectedError("須可信人工審核人核准（AI／匯入／未知／停用身分或冒用 baseline 皆不算）");
  }
  // 5) 每個模板須符合迷你文法；非基線另驗 key 與參數一致性
  for (const [k, v] of leaves(messages)) {
    try { parseMessage(v); } catch (e) { throw new PackRejectedError(`模板文法不符：${k}（${(e as Error).message}）`); }
  }
  if (source) {
    const srcMap = new Map(leaves(source.messages));
    for (const [k, v] of leaves(messages)) {
      const s = srcMap.get(k);
      if (s === undefined) throw new PackRejectedError(`譯文含基線不存在的 key：${k}`);
      let same = false;
      try { same = sameParams(s, v); } catch { same = false; }
      if (!same) throw new PackRejectedError(`參數集合／型別與基線不符：${k}`);
    }
  }
  const out = deepFreeze({ manifest: { ...manifest }, messages, approval: { ...record } });
  verified.add(out);
  return out;
}
