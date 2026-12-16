/**
 * WO-H02-HERO-INTEGRATION-01 · I-C3：首頁主視覺「緊急撤下」獨立入口程式。
 *
 * 獨立憑證：只用 yy_media_entry_takedown（LOGIN NOINHERIT）登入；不能發布／回退（DB 權限與受眾都不允許）。
 * 撤下不需核定章（R6：撤下是止血動作，由 H02 個人 passkey 確認＋權杖負責）；理由原文進 req，H02 確認頁顯示同一原文。
 * 流程：理由守門（§7-2）→ 以實際參數重算 req 驗權杖 → 單一交易呼叫 site_media_entry_v7_takedown → 有界重試。
 */
import { serviceRequestDigest, type PublicKeyRecord } from "../../modules/staff-identity/service-token";
import {
  assertEntryLogin, checkTakedownReason, ENTRY_ROLE, runEntryTransaction, takedownParams, verifyEntryToken,
  type EntryPool, type EntryResult, type RunDeps,
} from "./entry-common";

const AUD = "media-takedown-service" as const;
const ID = /^[A-Za-z0-9_.:-]{1,64}$/;

export type TakedownEntryDeps = {
  /** yy_media_entry_takedown 的連線池。 */
  entry: EntryPool;
  readTokenKeys: () => Promise<PublicKeyRecord[]>;
  environment: string;
  now?: () => Date;
  run?: RunDeps;
};
export type TakedownRequest = { token: string; slotKey: string; expectedLock: number; reason: string };

const fail = (reason: string, detail?: string): EntryResult => ({ ok: false, reason, detail, attempts: 0 });

export class HeroTakedownEntry {
  private ready = false;
  constructor(private readonly d: TakedownEntryDeps) {}

  async init(): Promise<void> {
    await assertEntryLogin(this.d.entry, ENTRY_ROLE[AUD]);
    this.ready = true;
  }

  async takedown(q: TakedownRequest): Promise<EntryResult> {
    if (!this.ready) return fail("entry_not_initialized");
    if (!q || typeof q.token !== "string" || !ID.test(q.slotKey) || !Number.isSafeInteger(q.expectedLock) || q.expectedLock < 0) {
      return fail("bad_request");
    }
    const r = checkTakedownReason(q.reason, q.expectedLock);
    if (!r.ok) return fail(r.reason);
    const t = verifyEntryToken(q.token, await this.d.readTokenKeys(), AUD, "takedown", this.d.environment,
      serviceRequestDigest("takedown", q.slotKey, takedownParams(q.expectedLock, q.reason)), (this.d.now?.() ?? new Date()).getTime());
    if (!t.ok) return fail(t.reason);
    return runEntryTransaction(this.d.entry, t.token.claims.jti,
      `SELECT * FROM site_media_entry_v7_takedown($1, $2, $3::jsonb, $4, $5, $6)`,
      [t.token.kid, t.token.publicKey, JSON.stringify(t.token.claims), q.slotKey, q.expectedLock, q.reason], this.d.run);
  }
}
