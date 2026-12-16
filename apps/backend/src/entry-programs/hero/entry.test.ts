// I-C3 入口程式單元測試（假資料庫；真 PostgreSQL 跨程序驗收在 prisma/site-media/id-int-pg-acceptance.mjs）。
import { createHash, createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import { b64url, json64, serviceRequestDigest, type PublicKeyRecord, type ServiceTokenClaims } from "../../modules/staff-identity/token-verify";
import { approvalMessage, type Approval } from "../../modules/site-media/hero-approval";
import { heroContentHash } from "../../modules/site-media/hero-slot.contract";
import { fsEntryMediaReader, type EntryMediaFs, type EntryMediaReader } from "./media-reader";
import { constants as fsConstants } from "node:fs/promises";
import {
  assertEntryLogin, assertKeyreadLogin, checkTakedownReason, codePointLength, ENTRY_MATRIX, ENTRY_ROLE, isUncertain, jsonbTextBytes,
  runEntryTransaction, takedownParams, type EntryConnection, type EntryPool,
} from "./entry-common";
import { environmentViolations, readStdinJson, REQUEST_MAX_BYTES } from "./run-process";
import type { TokenAudience } from "../../modules/staff-identity/token-verify";
import { HeroPublishEntry } from "./publish-entry";
import { HeroTakedownEntry } from "./takedown-entry";
import { checkRollbackHistory, type HistoryRow } from "./history-policy";

// A (7773703488): entry code, tests included, may not reach the H02 issuer, so fixtures sign with a local copy of the
// issuer's canonical JWS (the cross-process E2E signs with the real StaffServiceTokenService).
const rawPublicKey = (k: KeyObject) => (createPublicKey(k).export({ format: "jwk" }) as { x: string }).x;
function signServiceToken(claims: ServiceTokenClaims, kid: string, privateKey: KeyObject): string {
  const input = `${json64({ alg: "EdDSA", typ: "JWT", kid })}.${json64(claims)}`;
  return `${input}.${b64url(sign(null, Buffer.from(input, "ascii"), privateKey))}`;
}

const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const ENV = "ci";
const h02 = generateKeyPairSync("ed25519");
const KEYS: PublicKeyRecord[] = [{ kid: "h02-test-key", alg: "EdDSA", publicKey: rawPublicKey(h02.privateKey), activatedAt: new Date(NOW - 3600e3), retiredAt: null, revokedAt: null }];
const SUB = "user:stf_PPPPPPPPPPPPPPPP";
function token(op: "publish" | "rollback" | "takedown", target: string, params: Record<string, string>, over: Partial<ServiceTokenClaims> = {}) {
  const iat = Math.floor(NOW / 1000) - 5;
  const claims: ServiceTokenClaims = {
    iss: "h02-identity", aud: op === "takedown" ? "media-takedown-service" : "media-publish-service", env: ENV, op,
    req: serviceRequestDigest(op, target, params), sid: "a".repeat(64), sub: SUB, amr: ["webauthn", "uv"],
    authAt: iat - 30, iat, exp: iat + 60, jti: "0123456789abcdef0123456789abcdef", ...over,
  };
  return signServiceToken(claims, "h02-test-key", h02.privateKey);
}

type Call = { sql: string; params?: unknown[] };
/** B：啟動權限矩陣的假資料（預設＝完全符合 ENTRY_MATRIX 的乾淨入口登入）。 */
function loginFacts(aud: TokenAudience, over: Record<string, unknown> = {}): Record<string, unknown> {
  const role = ENTRY_ROLE[aud];
  const fns = Object.fromEntries(Object.entries(ENTRY_MATRIX[aud]).map(([k, v]) => [`fn_${k}`, v]));
  return { s: role, c: role, inh: false, iso: "read committed", elevated: false, member_of: [], ...fns, ...over };
}
/** 假連線池：依 SQL 片段回應；交易內的 v7 呼叫可依序拋出錯誤。 */
function fakePool(o: {
  login?: Record<string, unknown>;
  commitErrors?: Array<{ code?: string; message: string } | null>;
  candidate?: Record<string, unknown> | null;
  history?: Record<string, unknown>[];
  approvalKeys?: Record<string, unknown>[];
  entryErrors?: Array<{ code?: string; message: string } | null>;
  statuses?: Array<Record<string, unknown>>;
}) {
  const calls: Call[] = [];
  const errs = [...(o.entryErrors ?? [])];
  const sts = [...(o.statuses ?? [])];
  const cerrs = [...(o.commitErrors ?? [])];
  const q = async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params });
    if (sql.includes("session_user::text AS s")) return { rows: [o.login ?? loginFacts("media-publish-service")] };
    if (sql === "COMMIT") {
      const e = cerrs.shift();
      if (e) throw Object.assign(new Error(e.message), e.code ? { code: e.code } : {});
    }
    if (sql.includes("site_media_read_publish_candidate")) return { rows: o.candidate ? [o.candidate] : [] };
    if (sql.includes("site_media_read_rollback_history_v7")) return { rows: o.history ?? [] };
    if (sql.includes("site_media_read_approval_keys")) return { rows: o.approvalKeys ?? [] };
    if (sql.includes("site_media_entry_status")) return { rows: [sts.shift() ?? { state: "not_consumed" }] };
    if (sql.includes("site_media_entry_v7_")) {
      const e = errs.shift();
      if (e) throw Object.assign(new Error(e.message), e.code ? { code: e.code } : {});
      return { rows: [{ lockVersion: 9, publishGeneration: 4, auditId: "ent_x" }] };
    }
    return { rows: [] };
  };
  const pool: EntryPool & { calls: Call[] } = {
    calls,
    query: q as never,
    async connect() {
      return { query: q as never, release() {} } as EntryConnection;
    },
  };
  return pool;
}
const noSleep = { sleep: async () => undefined, random: () => 0 };

describe("撤下理由守門（§7-2，與 PG length()／jsonb::text 同算法）", () => {
  it("code point 計數，不是 UTF-16 長度", () => {
    expect(codePointLength("💍".repeat(3))).toBe(3);
    expect("💍".repeat(3).length).toBe(6);
  });
  it("jsonb::text 位元組數與 PostgreSQL 輸出格式一致", () => {
    // PG：SELECT octet_length(jsonb_build_object('lock','3','reason','a"\n')::text) = 31 → {"lock": "3", "reason": "a\"\n"}
    expect(jsonbTextBytes(takedownParams(3, 'a"\n'))).toBe(Buffer.byteLength('{"lock": "3", "reason": "a\\"\\n"}'));
  });
  it("邊界：空白拒、250 中文過、251 拒、250 Emoji 超 1000 bytes 拒、換行允許", () => {
    expect(checkTakedownReason(" \n\t", 1)).toEqual({ ok: false, reason: "reason_empty" });
    expect(checkTakedownReason("", 1)).toEqual({ ok: false, reason: "reason_empty" });
    expect(checkTakedownReason("理".repeat(250), 1)).toEqual({ ok: true });
    expect(checkTakedownReason("理".repeat(251), 1)).toEqual({ ok: false, reason: "reason_too_long" });
    expect(checkTakedownReason("💍".repeat(250), 1)).toEqual({ ok: false, reason: "params_too_large" });
    expect(checkTakedownReason("理".repeat(249) + "\n", 1)).toEqual({ ok: true });
  });
});

describe("單一交易＋有界重試（契約 §1）", () => {
  const SQL = "SELECT * FROM site_media_entry_v7_publish()";
  it("成功：一次交易、交易內只有 BEGIN／SET LOCAL／入口／COMMIT", async () => {
    const p = fakePool({});
    const r = await runEntryTransaction(p, "j", SQL, [], noSleep);
    expect(r).toMatchObject({ ok: true, attempts: 1, recoveredFromStatus: false });
    expect(p.calls.map((c) => c.sql.split(" ")[0])).toEqual(["BEGIN", "SET", "SELECT", "COMMIT"]);
  });
  it("確定性拒絕（P0403／P0409／P0422）不重試", async () => {
    for (const code of ["P0403", "P0409", "P0422"]) {
      const p = fakePool({ entryErrors: [{ code, message: "x" }] });
      const r = await runEntryTransaction(p, "j", SQL, [], noSleep);
      expect(r).toMatchObject({ ok: false, reason: `entry_rejected_${code}`, attempts: 1 });
      expect(p.calls.some((c) => c.sql.includes("entry_status"))).toBe(false);
    }
  });
  it("死結／鎖逾時 → 先查狀態；not_consumed 才用同一權杖重試，最多 2 次", async () => {
    const p = fakePool({ entryErrors: [{ code: "40P01", message: "deadlock" }, { code: "55P03", message: "lock" }, { code: "57014", message: "timeout" }] });
    const r = await runEntryTransaction(p, "j", SQL, [], noSleep);
    expect(r).toMatchObject({ ok: false, reason: "entry_retry_exhausted", attempts: 3 });
    expect(p.calls.filter((c) => c.sql.includes("entry_status")).length).toBe(3);
  });
  it("連線中斷（不確定是否提交）→ 狀態 executed 直接回結果，不重送", async () => {
    const p = fakePool({ entryErrors: [{ message: "Connection terminated unexpectedly" }],
      statuses: [{ state: "executed", auditId: "ent_j", lockVersion: 5, publishGeneration: 2 }] });
    const r = await runEntryTransaction(p, "j", SQL, [], noSleep);
    expect(r).toEqual({ ok: true, outcome: { auditId: "ent_j", lockVersion: 5, publishGeneration: 2 }, attempts: 1, recoveredFromStatus: true });
    expect(p.calls.filter((c) => c.sql.includes("site_media_entry_v7_")).length).toBe(1);
  });
  it("in_progress → 等待再查；expired／unknown → 停止", async () => {
    const p1 = fakePool({ entryErrors: [{ code: "57014", message: "t" }], statuses: [{ state: "in_progress" }, { state: "in_progress" }, { state: "expired" }] });
    expect(await runEntryTransaction(p1, "j", SQL, [], noSleep)).toMatchObject({ ok: false, reason: "entry_status_expired" });
    const p2 = fakePool({ entryErrors: [{ code: "57014", message: "t" }], statuses: [{ state: "unknown" }] });
    expect(await runEntryTransaction(p2, "j", SQL, [], noSleep)).toMatchObject({ ok: false, reason: "entry_status_unknown" });
  });
});

// ── 發布入口 ──
const ap = generateKeyPairSync("ed25519");
const apDer = ap.publicKey.export({ format: "der", type: "spki" }).toString("base64");
const bytes = Buffer.from("RIFF....WEBPVP8 synthetic");
const fileHash = createHash("sha256").update(bytes).digest("hex");
const media = (b: Buffer | null = bytes): EntryMediaReader => ({ get: async () => b });
const meta = { cx: 0.5 } as never;
const base = { slotKey: "home.hero", kind: "image" as const, assetId: "a1", assetHash: fileHash, contractVersion: "hero-slot/v1", alt: "鑽戒", metadata: meta };
const contentHash = heroContentHash(base);
const candidate = { versionId: "v1", slotKey: "home.hero", contractVersion: "hero-slot/v1", alt: "鑽戒", metadata: meta, contentHash, assetId: "a1",
  assetHash: fileHash, storageKey: `${fileHash}.webp`, fileHash, byteSize: bytes.length, provenance: "verified", lockVersion: 7, publishGeneration: 3 };
function approval(over: Partial<Approval> = {}): Approval {
  const u = { action: "publish" as const, slotKey: "home.hero", generation: 3, environment: ENV, keyId: "key-1", targetVersionId: "v1", contentHash,
    nonce: "nonce-aaaaaaaaaaaaaaaa", issuedAt: new Date(NOW - 60e3).toISOString(), expiresAt: new Date(NOW + 3600e3).toISOString(),
    decisionRef: "WO-TEST", approver: "gpt-director", ...over };
  const { signature: _s, ...unsigned } = { ...u, signature: "" };
  return { ...unsigned, signature: sign(null, Buffer.from(approvalMessage(unsigned)), ap.privateKey).toString("base64") };
}
const apKeys = [{ keyId: "key-1", publicKey: apDer, activatedAt: new Date(NOW - 86400e3), retiredAt: null, revokedAt: null }];
const pubParams = { version: "v1", lock: "7", generation: "3", approval: "apr1" };
async function publishEntry(pool: EntryPool, m = media()) {
  const e = new HeroPublishEntry({ entry: pool, readTokenKeys: async () => KEYS, media: m, environment: ENV, now: () => new Date(NOW), run: noSleep });
  await e.init();
  return e;
}

describe("發布入口（獨立憑證、公鑰來源、驗章、素材完整性）", () => {
  it("登入身分不是 NOINHERIT yy_media_entry_publish → 啟動失敗", async () => {
    const p = fakePool({ login: loginFacts("media-takedown-service") });
    await expect(new HeroPublishEntry({ entry: p, readTokenKeys: async () => KEYS, media: media(), environment: ENV }).init()).rejects.toThrow(/^entry_login_mismatch$/);
    const p2 = fakePool({ login: loginFacts("media-publish-service", { inh: true }) });
    await expect(new HeroPublishEntry({ entry: p2, readTokenKeys: async () => KEYS, media: media(), environment: ENV }).init()).rejects.toThrow(/^entry_login_mismatch$/);
  });
  it("全部通過 → 單一交易呼叫 v7 publish，參數取自候選（lock／generation）", async () => {
    const p = fakePool({ candidate, approvalKeys: apKeys });
    const r = await (await publishEntry(p)).publish({ token: token("publish", "home.hero", pubParams), slotKey: "home.hero", versionId: "v1", approval: approval(), approvalId: "apr1" });
    expect(r).toMatchObject({ ok: true, attempts: 1 });
    const call = p.calls.find((c) => c.sql.includes("site_media_entry_v7_publish") && !c.sql.includes("session_user"))!;
    expect(call.params?.slice(0, 2)).toEqual(["h02-test-key", KEYS[0].publicKey]);
    expect(call.params?.slice(3, 7)).toEqual(["home.hero", "v1", 7, 3]);
  });
  it("權杖確認的參數與目前候選不同（槽位已變）→ token_request_mismatch，不進交易", async () => {
    const p = fakePool({ candidate: { ...candidate, lockVersion: 8 }, approvalKeys: apKeys });
    const r = await (await publishEntry(p)).publish({ token: token("publish", "home.hero", pubParams), slotKey: "home.hero", versionId: "v1", approval: approval(), approvalId: "apr1" });
    expect(r).toMatchObject({ ok: false, reason: "token_request_mismatch" });
    expect(p.calls.some((c) => c.sql.includes("BEGIN"))).toBe(false);
  });
  it("撤下權杖拿來發布 → token_bad_audience", async () => {
    const p = fakePool({ candidate, approvalKeys: apKeys });
    const r = await (await publishEntry(p)).publish({ token: token("takedown", "home.hero", pubParams), slotKey: "home.hero", versionId: "v1", approval: approval(), approvalId: "apr1" });
    expect(r).toMatchObject({ ok: false, reason: "token_bad_audience" });
  });
  it("素材被換（私有庫位元組雜湊不符）→ asset_hash_mismatch", async () => {
    const p = fakePool({ candidate, approvalKeys: apKeys });
    const r = await (await publishEntry(p, media(Buffer.from("tampered")))).publish({ token: token("publish", "home.hero", pubParams), slotKey: "home.hero", versionId: "v1", approval: approval(), approvalId: "apr1" });
    expect(r).toMatchObject({ ok: false, reason: "asset_hash_mismatch" });
  });
  it("素材未驗證來源 → asset_not_verified；版本內容雜湊不符 → content_hash_mismatch", async () => {
    const p1 = fakePool({ candidate: { ...candidate, provenance: "unverified" }, approvalKeys: apKeys });
    expect(await (await publishEntry(p1)).publish({ token: token("publish", "home.hero", pubParams), slotKey: "home.hero", versionId: "v1", approval: approval(), approvalId: "apr1" }))
      .toMatchObject({ reason: "asset_not_verified" });
    const p2 = fakePool({ candidate: { ...candidate, alt: "被改過" }, approvalKeys: apKeys });
    expect(await (await publishEntry(p2)).publish({ token: token("publish", "home.hero", pubParams), slotKey: "home.hero", versionId: "v1", approval: approval(), approvalId: "apr1" }))
      .toMatchObject({ reason: "content_hash_mismatch" });
  });
  it("核定章被改、核定鑰匙已撤銷 → 拒絕", async () => {
    const p = fakePool({ candidate, approvalKeys: apKeys });
    const bad = { ...approval(), decisionRef: "WO-OTHER" };
    expect(await (await publishEntry(p)).publish({ token: token("publish", "home.hero", pubParams), slotKey: "home.hero", versionId: "v1", approval: bad, approvalId: "apr1" }))
      .toMatchObject({ reason: "approval_HERO_APPROVAL_BAD_SIGNATURE" });
    const p2 = fakePool({ candidate, approvalKeys: [{ ...apKeys[0], revokedAt: new Date(NOW - 1000) }] });
    expect(await (await publishEntry(p2)).publish({ token: token("publish", "home.hero", pubParams), slotKey: "home.hero", versionId: "v1", approval: approval(), approvalId: "apr1" }))
      .toMatchObject({ reason: "approval_HERO_APPROVAL_KEY_UNKNOWN" });
  });
  it("回退：完整歷史通過 → 單一交易 v7 rollback；歷史任一筆簽章無效 → rollback_evidence_invalid（不進交易）", async () => {
    const rbParams = { source: "v0", lock: "7", generation: "3", approval: "apr2" };
    const req = (p: EntryPool) => publishEntry(p).then((e) => e.rollback({ token: token("rollback", "home.hero", rbParams), slotKey: "home.hero",
      sourceVersionId: "v0", approval: approval({ action: "rollback", targetVersionId: "v0" }), approvalId: "apr2", evidenceApprovalId: "apr0" }));
    const good = fakePool({ history: [histRow()], approvalKeys: apKeys });
    expect(await req(good)).toMatchObject({ ok: true, attempts: 1 });
    const call = good.calls.find((c) => c.sql.includes("site_media_entry_v7_rollback") && !c.sql.includes("session_user"))!;
    expect(call.params?.slice(3, 7)).toEqual(["home.hero", "v0", 7, 3]);
    const forged = histRow({ approval: { ...histRow().approval, decisionRef: "WO-FORGED" } });
    const p = fakePool({ history: [histRow(), forged], approvalKeys: apKeys });
    expect(await req(p)).toMatchObject({ ok: false, reason: "rollback_evidence_invalid" });
    expect(p.calls.some((c) => c.sql === "BEGIN ISOLATION LEVEL READ COMMITTED")).toBe(false);
  });
});

// ── C：回退歷史一致政策 ──
/** v0 的一個合法 published 事件（核定在 NOW-2h 簽發、NOW-2h+30s 消耗；鑰匙 NOW-1d 啟用） */
function histRow(over: Partial<Record<keyof HistoryRow, unknown>> = {}): HistoryRow {
  const hb = { ...base };
  const ch = heroContentHash(hb);
  const issued = NOW - 7200e3, consumed = issued + 30e3;
  const ap = approval({ targetVersionId: "v0", generation: 1, contentHash: ch, issuedAt: new Date(issued).toISOString(), expiresAt: new Date(issued + 3600e3).toISOString() });
  return { versionId: "v0", slotKey: "home.hero", revision: 10, contractVersion: hb.contractVersion, alt: hb.alt, metadata: hb.metadata,
    contentHash: ch, rollbackSourceVersionId: null, assetId: hb.assetId, assetHash: fileHash, storageKey: `${fileHash}.webp`, fileHash,
    mimeType: "image/webp", byteSize: bytes.length, provenance: "verified", auditId: "aud0", eventAction: "published",
    eventAt: new Date(consumed), eventSourceVersionId: null, approvalId: "apr0", approval: ap as unknown as Record<string, unknown>,
    approvalConsumedAt: new Date(consumed), keyId: "key-1", publicKey: apDer, keyActivatedAt: new Date(NOW - 86400e3), keyRetiredAt: null,
    keyRevokedAt: null, lockVersion: 7, publishGeneration: 3, ...over } as HistoryRow;
}
describe("C 回退歷史一致政策（history-policy H1–H7）", () => {
  const o = { slotKey: "home.hero", sourceVersionId: "v0", environment: ENV, evidenceApprovalId: "apr0" };
  const issued = NOW - 7200e3, consumed = issued + 30e3;
  it("合法歷史通過；多筆一致的事件也通過", () => {
    expect(checkRollbackHistory([histRow()], o)).toMatchObject({ ok: true });
    const second = histRow({ auditId: "aud1", approvalId: "apr9" });
    expect(checkRollbackHistory([histRow(), second], o)).toMatchObject({ ok: true });
  });
  it("H1／H2／H7：無事件、各列內容不一致、內容被改（雜湊重算不符）、指定證據不在歷史中 → 拒絕", () => {
    expect(checkRollbackHistory([], o)).toEqual({ ok: false, reason: "rollback_history_not_found" });
    expect(checkRollbackHistory([histRow(), histRow({ byteSize: 1 })], o)).toEqual({ ok: false, reason: "rollback_history_inconsistent" });
    expect(checkRollbackHistory([histRow({ versionId: "v9" })], o)).toEqual({ ok: false, reason: "rollback_history_inconsistent" });
    expect(checkRollbackHistory([histRow({ alt: "被改過的替代文字" })], o)).toEqual({ ok: false, reason: "rollback_content_hash_mismatch" });
    expect(checkRollbackHistory([histRow({ metadata: { cx: 0.9 } })], o)).toEqual({ ok: false, reason: "rollback_content_hash_mismatch" });
    expect(checkRollbackHistory([histRow()], { ...o, evidenceApprovalId: "apr_other" })).toEqual({ ok: false, reason: "rollback_evidence_not_in_history" });
  });
  it("H3：環境、事件型別與核定動作／目標不一致 → rollback_evidence_mismatch", () => {
    expect(checkRollbackHistory([histRow()], { ...o, environment: "prod" })).toEqual({ ok: false, reason: "rollback_evidence_mismatch" });
    expect(checkRollbackHistory([histRow({ eventAction: "rolled_back" })], o)).toEqual({ ok: false, reason: "rollback_evidence_mismatch" });
    expect(checkRollbackHistory([histRow({ keyId: "key-2" })], o)).toEqual({ ok: false, reason: "rollback_evidence_mismatch" });
  });
  it("H4：消耗在到期之後、消耗早於簽發 5 分以上、事件與消耗不同交易 → rollback_evidence_window", () => {
    expect(checkRollbackHistory([histRow({ approvalConsumedAt: new Date(issued + 3600e3), eventAt: new Date(issued + 3600e3) })], o)).toEqual({ ok: false, reason: "rollback_evidence_window" });
    expect(checkRollbackHistory([histRow({ approvalConsumedAt: new Date(issued - 301e3), eventAt: new Date(issued - 301e3) })], o)).toEqual({ ok: false, reason: "rollback_evidence_window" });
    expect(checkRollbackHistory([histRow({ eventAt: new Date(consumed + 5000) })], o)).toEqual({ ok: false, reason: "rollback_evidence_window" });
  });
  it("H5：鑰匙已撤銷、消耗後才啟用、簽發後消耗前退役 → rollback_evidence_key_invalid；消耗後才退役仍有效", () => {
    expect(checkRollbackHistory([histRow({ keyRevokedAt: new Date(NOW - 1000) })], o)).toEqual({ ok: false, reason: "rollback_evidence_key_invalid" });
    expect(checkRollbackHistory([histRow({ keyActivatedAt: new Date(issued + 10e3) })], o)).toEqual({ ok: false, reason: "rollback_evidence_key_invalid" });
    expect(checkRollbackHistory([histRow({ keyRetiredAt: new Date(issued + 10e3) })], o)).toEqual({ ok: false, reason: "rollback_evidence_key_invalid" });
    expect(checkRollbackHistory([histRow({ keyRetiredAt: new Date(consumed + 10e3) })], o)).toMatchObject({ ok: true });
  });
  it("回退入口：歷史素材位元組數與私有庫不符 → asset_size_mismatch（不進交易）", async () => {
    const p = fakePool({ history: [histRow({ byteSize: bytes.length + 1 })], approvalKeys: apKeys });
    const r = await (await publishEntry(p)).rollback({ token: token("rollback", "home.hero", { source: "v0", lock: "7", generation: "3", approval: "apr2" }),
      slotKey: "home.hero", sourceVersionId: "v0", approval: approval({ action: "rollback", targetVersionId: "v0" }), approvalId: "apr2", evidenceApprovalId: "apr0" });
    expect(r).toMatchObject({ ok: false, reason: "asset_size_mismatch" });
    expect(p.calls.some((c) => c.sql.startsWith("BEGIN"))).toBe(false);
  });
});

describe("撤下入口（獨立憑證、理由守門）", () => {
  const login = loginFacts("media-takedown-service");
  const mk = async (p: EntryPool) => {
    const e = new HeroTakedownEntry({ entry: p, readTokenKeys: async () => KEYS, environment: ENV, now: () => new Date(NOW), run: noSleep });
    await e.init();
    return e;
  };
  it("發布入口登入不能啟動撤下程式", async () => {
    await expect(new HeroTakedownEntry({ entry: fakePool({}), readTokenKeys: async () => KEYS, environment: ENV }).init()).rejects.toThrow(/^entry_login_mismatch$/);
  });
  it("理由原文進 req：與確認時相同才通過；改一個字 → token_request_mismatch", async () => {
    const reason = "緊急撤下：素材授權爭議\n請法務確認";
    const p = fakePool({ login });
    const e = await mk(p);
    const tk = token("takedown", "home.hero", takedownParams(4, reason));
    expect(await e.takedown({ token: tk, slotKey: "home.hero", expectedLock: 4, reason })).toMatchObject({ ok: true });
    expect(await e.takedown({ token: tk, slotKey: "home.hero", expectedLock: 4, reason: reason + "。" })).toMatchObject({ ok: false, reason: "token_request_mismatch" });
  });
  it("理由超長／全空白／Emoji 超位元組 → 不驗權杖、不進交易", async () => {
    const p = fakePool({ login });
    const e = await mk(p);
    for (const [reason, why] of [["理".repeat(251), "reason_too_long"], ["   ", "reason_empty"], ["💍".repeat(250), "params_too_large"]]) {
      expect(await e.takedown({ token: "x", slotKey: "home.hero", expectedLock: 1, reason })).toMatchObject({ ok: false, reason: why });
    }
    expect(p.calls.some((c) => c.sql.includes("BEGIN"))).toBe(false);
  });
  it("發布權杖拿來撤下 → token_bad_audience", async () => {
    const e = await mk(fakePool({ login }));
    const tk = token("publish", "home.hero", takedownParams(1, "r"));
    expect(await e.takedown({ token: tk, slotKey: "home.hero", expectedLock: 1, reason: "r" })).toMatchObject({ ok: false, reason: "token_bad_audience" });
  });
});

const NOFOLLOW = typeof fsConstants.O_NOFOLLOW === "number";
describe.runIf(NOFOLLOW)("A/B 唯讀素材讀取器（fsEntryMediaReader，真檔案系統；需 O_NOFOLLOW 平台）", () => {
  const mk = async () => {
    const { mkdtemp, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = await mkdtemp(join(tmpdir(), "yy-entry-media-"));
    const ok = Buffer.from("RIFF-entry-media-ok");
    const key = `${createHash("sha256").update(ok).digest("hex")}.webp`;
    await writeFile(join(dir, key), ok);
    return { dir, key, ok, join, writeFile };
  };

  it("讀到並驗雜湊；不存在回 null；只有 get、沒有寫入能力", async () => {
    const { dir, key, ok } = await mk();
    const r = fsEntryMediaReader(dir);
    expect(Buffer.from((await r.get(key))!)).toEqual(ok);
    expect(await r.get(`${"0".repeat(64)}.webp`)).toBeNull();
    expect(Object.keys(r)).toEqual(["get"]);
  });

  it("鍵格式／路徑穿越拒絕；內容被換（雜湊不符）拒絕；超過大小上限在讀取前拒絕", async () => {
    const { dir, key, join, writeFile } = await mk();
    const r = fsEntryMediaReader(dir);
    for (const bad of ["../x.webp", `${"a".repeat(64)}.png`, `sub/${"a".repeat(64)}.webp`, "", `${"A".repeat(64)}.webp`]) {
      await expect(r.get(bad)).rejects.toThrow(/media_key_invalid/);
    }
    const other = `${"b".repeat(64)}.webp`;
    await writeFile(join(dir, other), Buffer.from("not-matching"));
    await expect(r.get(other)).rejects.toThrow(/media_integrity_failed/);
    await expect(fsEntryMediaReader(dir, { maxBytes: 4 }).get(key)).rejects.toThrow(/media_too_large/);
  });

  it("符號連結與目錄不是一般檔案 → 拒絕（不跟隨）", async () => {
    const { dir, key, join } = await mk();
    const { mkdir, symlink } = await import("node:fs/promises");
    const r = fsEntryMediaReader(dir);
    const asDir = `${"c".repeat(64)}.webp`;
    await mkdir(join(dir, asDir));
    await expect(r.get(asDir)).rejects.toThrow(/media_not_regular_file/);
    const link = `${"d".repeat(64)}.webp`;
    let linked = true;
    try { await symlink(join(dir, key), join(dir, link)); } catch { linked = false; } // Windows without symlink privilege
    if (linked) await expect(r.get(link)).rejects.toThrow(/media_not_regular_file/);
  });
});

describe("I-Z-R2 素材讀取 O_NOFOLLOW 加固與資源生命週期（注入檔案系統，所有平台）", () => {
  const good = Buffer.from("RIFF-izr2-ok");
  const key = `${createHash("sha256").update(good).digest("hex")}.webp`;
  type H = { closed: number };
  const fakeFs = (o: { lstatFile?: boolean; openErr?: string; isFile?: boolean; size?: number; bytes?: Uint8Array; readErr?: Error; noFollow?: number | undefined } = {}) => {
    const h: H = { closed: 0 };
    let flags = -1;
    const fs: EntryMediaFs = {
      lstat: async () => ({ isFile: () => o.lstatFile ?? true }),
      open: async (_p, f) => {
        flags = f;
        if (o.openErr) throw Object.assign(new Error("x"), { code: o.openErr });
        return {
          stat: async () => ({ isFile: () => o.isFile ?? true, size: o.size ?? (o.bytes ?? good).length }),
          readFile: async () => { if (o.readErr) throw o.readErr; return o.bytes ?? good; },
          close: async () => { h.closed++; },
        };
      },
      noFollow: "noFollow" in o ? o.noFollow : 0x20000,
    };
    return { fs, h, flags: () => flags };
  };
  it("平台無 O_NOFOLLOW → 拒絕（media_platform_unsupported），不開檔、不以雜湊代替隔離", async () => {
    const f = fakeFs({ noFollow: undefined });
    await expect(fsEntryMediaReader("/m", { fs: f.fs }).get(key)).rejects.toThrow(/^media_platform_unsupported$/);
    expect(f.flags()).toBe(-1);
  });
  it("open 一律帶 O_NOFOLLOW；lstat 之後被換成符號連結（open 回 ELOOP）→ media_not_regular_file", async () => {
    const f = fakeFs();
    expect(Buffer.from((await fsEntryMediaReader("/m", { fs: f.fs }).get(key))!)).toEqual(good);
    expect(f.flags() & 0x20000).toBe(0x20000);
    expect(f.h.closed).toBe(1);
    await expect(fsEntryMediaReader("/m", { fs: fakeFs({ openErr: "ELOOP" }).fs }).get(key)).rejects.toThrow(/^media_not_regular_file$/);
    expect(await fsEntryMediaReader("/m", { fs: fakeFs({ openErr: "ENOENT" }).fs }).get(key)).toBeNull();
  });
  it("資源生命週期：開檔後任何失敗（非一般檔、過大、讀取逾時、讀取中變動、雜湊不符）都恰好關檔一次", async () => {
    const cases: Array<[Parameters<typeof fakeFs>[0], RegExp]> = [
      [{ isFile: false }, /^media_not_regular_file$/],
      [{ size: 21 * 1024 * 1024 }, /^media_too_large$/],
      [{ readErr: Object.assign(new Error("aborted"), { name: "AbortError" }) }, /aborted/],
      [{ size: good.length + 1 }, /^media_changed_while_reading$/],
      [{ bytes: Buffer.from("RIFF-izr2-xx") }, /^media_integrity_failed$/],
    ];
    for (const [o, re] of cases) {
      const f = fakeFs(o);
      await expect(fsEntryMediaReader("/m", { fs: f.fs }).get(key)).rejects.toThrow(re);
      expect(f.h.closed).toBe(1);
    }
  });
});

describe("B 入口安全加固（7773703488）", () => {
  it("啟動權限矩陣：提升屬性、屬於他角色、能執行他方入口／舊 consume／H02 公鑰、不能查狀態、身分不一致、隔離等級 → 全部拒絕", async () => {
    const pub = "media-publish-service" as const, td = "media-takedown-service" as const;
    await expect(assertEntryLogin(fakePool({ login: loginFacts(pub) }), pub)).resolves.toBeUndefined();
    await expect(assertEntryLogin(fakePool({ login: loginFacts(td) }), td)).resolves.toBeUndefined();
    const bad: Array<[TokenAudience, Record<string, unknown>]> = [
      [pub, { elevated: true }], [pub, { member_of: ["yy_media_entry_takedown"] }], [pub, { member_of: ["yy_identity_keyread"] }],
      [pub, { fn_takedown: true }], [pub, { fn_consume: true }], [pub, { fn_keys: true }], [pub, { fn_status: false }], [pub, { fn_rollback: false }],
      [td, { fn_publish: true }], [td, { fn_rollback: true }], [td, { fn_keys: true }],
      [pub, { c: "yy_media_publisher" }], [pub, { iso: "serializable" }], [pub, { member_of: null }],
    ];
    for (const [aud, over] of bad) {
      await expect(assertEntryLogin(fakePool({ login: loginFacts(aud, over) }), aud), JSON.stringify(over)).rejects.toThrow(/^entry_login_mismatch$/);
    }
  });

  it("keyread 登入：恰只屬於 yy_identity_keyread、NOINHERIT、無入口權限，SET ROLE 後才讀公鑰；入口憑證拿來當 keyread → 拒絕", async () => {
    const kr = (before: Record<string, unknown>, after: Record<string, unknown> = { c: "yy_identity_keyread", k: true }) => {
      const calls: string[] = [];
      return { calls, query: async (sql: string) => { calls.push(sql); return { rows: [sql.includes("session_user::text AS s") ? before : after] }; } };
    };
    const ok = { s: "yy_keyread_login", c: "yy_keyread_login", inh: false, elevated: false, member_of: ["yy_identity_keyread"],
      fn_publish: false, fn_rollback: false, fn_takedown: false, fn_status: false, fn_consume: false, fn_keys: false };
    const good = kr(ok);
    await assertKeyreadLogin(good as never);
    expect(good.calls[1]).toBe("SET ROLE yy_identity_keyread");
    for (const over of [{ s: "yy_media_entry_publish" }, { s: "yy_identity_keyread" }, { inh: true }, { elevated: true },
      { member_of: ["yy_identity_keyread", "yy_media_publisher"] }, { member_of: [] }, { fn_publish: true }, { fn_status: true }]) {
      const c = kr({ ...ok, ...over });
      await expect(assertKeyreadLogin(c as never), JSON.stringify(over)).rejects.toThrow(/^keyread_login_mismatch$/);
      expect(c.calls.some((x) => x.startsWith("SET ROLE"))).toBe(false);
    }
    await expect(assertKeyreadLogin(kr(ok, { c: "yy_keyread_login", k: false }) as never)).rejects.toThrow(/^keyread_login_mismatch$/);
  });

  it("COMMIT 不確定（Node ECONNRESET）→ 先查狀態 executed → 回原結果，入口函式只送一次", async () => {
    expect([isUncertain(Object.assign(new Error("x"), { code: "ECONNRESET" })), isUncertain(new Error("Query read timeout")),
      isUncertain(Object.assign(new Error("x"), { code: "08006" })), isUncertain(Object.assign(new Error("x"), { code: "P0409" })),
      isUncertain(Object.assign(new Error("x"), { code: "EPIPE" })), isUncertain(Object.assign(new Error("x"), { code: "XX000", syscall: "read" }))]).toEqual([true, true, true, false, true, true]);
    const p = fakePool({ commitErrors: [{ code: "ECONNRESET", message: "read ECONNRESET" }],
      statuses: [{ state: "executed", auditId: "ent_c", lockVersion: 7, publishGeneration: 3 }] });
    const r = await runEntryTransaction(p, "j", "SELECT * FROM site_media_entry_v7_publish()", [], noSleep);
    expect(r).toEqual({ ok: true, outcome: { auditId: "ent_c", lockVersion: 7, publishGeneration: 3 }, attempts: 1, recoveredFromStatus: true });
    expect(p.calls.filter((c) => c.sql.includes("site_media_entry_v7_")).length).toBe(1);
    expect(p.calls.some((c) => c.sql === "ROLLBACK")).toBe(false); // 不明連線直接丟棄
  });

  it("結果不確定且狀態查不到 → uncertain，保留狀態、不重送；不確定的網路錯誤＋not_consumed 才用同一權杖重試", async () => {
    const SQL = "SELECT * FROM site_media_entry_v7_publish()";
    const p = fakePool({ entryErrors: [{ code: "ETIMEDOUT", message: "connect ETIMEDOUT 10.0.0.1:5432" }] });
    const realQuery = p.query;
    p.query = (async (sql: string, params?: unknown[]) => {
      if (sql.includes("site_media_entry_status")) throw new Error("status unreachable");
      return realQuery(sql, params);
    }) as typeof p.query;
    const r = await runEntryTransaction(p, "j", SQL, [], noSleep);
    expect(r).toEqual({ ok: false, reason: "entry_status_undetermined", attempts: 1, uncertain: true });
    expect(p.calls.filter((c) => c.sql.includes("site_media_entry_v7_")).length).toBe(1);
    const p2 = fakePool({ entryErrors: [{ code: "EPIPE", message: "write EPIPE" }], statuses: [{ state: "not_consumed" }] });
    expect(await runEntryTransaction(p2, "j", SQL, [], noSleep)).toMatchObject({ ok: true, attempts: 2 });
  });

  it("對外只回原因碼：資料庫原文、SQLSTATE 以外的錯誤訊息不出現在結果中", async () => {
    const SECRET = "permission denied for table secret_payroll; DETAIL: user=yy_owner host=10.0.0.9";
    const p = fakePool({ entryErrors: [{ code: "42501", message: SECRET }] });
    const r = await runEntryTransaction(p, "j", "SELECT * FROM site_media_entry_v7_publish()", [], noSleep);
    expect(r).toEqual({ ok: false, reason: "entry_rejected_42501", attempts: 1 });
    expect(JSON.stringify(r)).not.toMatch(/secret_payroll|DETAIL|10\.0\.0\.9/);
  });

  it("環境隔離：只回變數名稱；他方憑證／無關秘密／多餘 HERO_*／撤下帶素材目錄 → 拒絕", () => {
    const base = { PATH: "/usr/bin", HERO_ENTRY_DATABASE_URL: "postgres://a:pw@h/d", HERO_KEYREAD_DATABASE_URL: "postgres://k:pw@h/d", HERO_ENVIRONMENT: "ci", PGTZ: "UTC" };
    expect(environmentViolations({ ...base, HERO_MEDIA_DIR: "/m" }, "publish")).toEqual([]);
    expect(environmentViolations(base, "takedown")).toEqual([]);
    expect(environmentViolations({ ...base, HERO_MEDIA_DIR: "/m" }, "takedown")).toEqual(["HERO_MEDIA_DIR"]);
    const leaked = { ...base, HERO_MEDIA_DIR: "/m", DATABASE_URL: "postgres://app:TOPSECRET@h/d", H02_SIGNING_KEY: "TOPSECRET",
      PGPASSWORD: "TOPSECRET", ADMIN_KEY: "TOPSECRET", HERO_TAKEDOWN_DATABASE_URL: "postgres://t:TOPSECRET@h/d", GITHUB_TOKEN: "TOPSECRET", JWT_SECRET: "x" };
    const v = environmentViolations(leaked, "publish");
    expect(v).toEqual(["ADMIN_KEY", "DATABASE_URL", "GITHUB_TOKEN", "H02_SIGNING_KEY", "HERO_TAKEDOWN_DATABASE_URL", "JWT_SECRET", "PGPASSWORD"]);
    expect(JSON.stringify(v)).not.toMatch(/TOPSECRET/);
    expect(environmentViolations({ PATH: "/usr/bin" }, "publish")).toEqual(
      ["HERO_ENTRY_DATABASE_URL(missing)", "HERO_ENVIRONMENT(missing)", "HERO_KEYREAD_DATABASE_URL(missing)", "HERO_MEDIA_DIR(missing)"]);
  });

  it("請求大小上限與格式：超過 64 KiB → request_too_large；不是 JSON → request_malformed", async () => {
    async function* chunks(parts: string[]) { for (const x of parts) yield Buffer.from(x); }
    await expect(readStdinJson(chunks(["{\"a\":\"", "x".repeat(REQUEST_MAX_BYTES), "\"}"]))).rejects.toThrow(/^request_too_large$/);
    await expect(readStdinJson(chunks(["{not json"]))).rejects.toThrow(/^request_malformed$/);
    await expect(readStdinJson(chunks(['{"op":"publish"}']))).resolves.toEqual({ op: "publish" });
  });
});
