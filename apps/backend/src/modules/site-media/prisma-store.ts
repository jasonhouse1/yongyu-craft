/**
 * WO-HERO-SLOT-01 · B：SiteMediaStore 的 Prisma 實作（G2-R2：對齊 SQL r4）。
 * - 每個寫入流程一個互動式交易；版位列經 site_media_ensure_slot 建立後以 SELECT … FOR UPDATE 鎖定。
 * - 發布／回退／撤下只呼叫 r4 的 SECURITY DEFINER 入口函式（應用角色 yy_app 無直接寫入權）。
 * - 入口的 SQLSTATE：P0409→conflict、P0403→approval、P0422→state、23505（nonce）→NonceConflictError。
 * - 公開讀取以 REPEATABLE READ 唯讀交易取單一一致快照（R2-05）。
 * 狀態：**未在任何資料庫執行（NOT_RUN）**；真 DB 驗收由 CI PostgreSQL service container 執行。
 */
import { randomUUID } from "node:crypto";
import { Prisma } from "../../../generated/prisma/client";
import { prisma } from "../../shared/db/prisma";
import type { HeroMetadata } from "./hero-slot.contract";
import {
  DuplicateAssetError,
  EntryRejectedError,
  NonceConflictError,
  type ApprovalRec,
  type AssetRec,
  type PublishEvidence,
  type PublishResult,
  type SiteMediaStore,
  type SiteMediaTx,
  type SlotRec,
  type VersionRec,
} from "./store";

type Db = Prisma.TransactionClient | typeof prisma;

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/** 從 Prisma／驅動錯誤取出 PostgreSQL SQLSTATE（不同版本的錯誤形狀不同）。 */
function sqlState(e: unknown): string | null {
  const x = e as { code?: unknown; meta?: { code?: unknown; driverAdapterError?: { cause?: { originalCode?: unknown; code?: unknown } } }; cause?: { code?: unknown }; message?: unknown };
  const cands = [x?.meta?.code, x?.meta?.driverAdapterError?.cause?.originalCode, x?.meta?.driverAdapterError?.cause?.code, x?.cause?.code, x?.code];
  for (const c of cands) if (typeof c === "string" && /^[0-9A-Z]{5}$/.test(c)) return c;
  const m = typeof x?.message === "string" ? x.message.match(/\b(P04(?:03|09|22)|23505)\b/) : null;
  return m ? m[1] : null;
}
function mapEntryError(e: unknown): never {
  switch (sqlState(e)) {
    case "P0409": throw new EntryRejectedError("conflict", "slot changed");
    case "P0403": throw new EntryRejectedError("approval", "approval rejected by database");
    case "P0422": throw new EntryRejectedError("state", "state rejected by database");
    case "23505": throw new NonceConflictError();
    default: throw e;
  }
}

const toVersion = (v: {
  id: string; slotKey: string; revision: number; kind: string; assetId: string; assetHash: string; contractVersion: string;
  alt: string; metadata: unknown; contentHash: string; status: string; rollbackSourceVersionId: string | null; createdBy: string; createdAt: Date;
}): VersionRec => {
  // G2 F04：不以硬編掩蓋不合法的資料庫值
  if (v.kind !== "image") throw new Error(`site_media_versions.kind 不合法：${v.kind}`);
  if (!["draft", "submitted", "published", "superseded"].includes(v.status)) throw new Error(`site_media_versions.status 不合法：${v.status}`);
  return { ...v, kind: "image", metadata: v.metadata as HeroMetadata, status: v.status as VersionRec["status"] };
};

const toSlot = (s: SlotRec): SlotRec => ({
  slotKey: s.slotKey, draftVersionId: s.draftVersionId, publishedVersionId: s.publishedVersionId,
  publishGeneration: Number(s.publishGeneration), lockVersion: Number(s.lockVersion),
});

const toApproval = (a: {
  action: string; slotKey: string; targetVersionId: string; contentHash: string; generation: number; environment: string; keyId: string;
  nonce: string; issuedAt: Date; expiresAt: Date; decisionRef: string; approver: string; signature: string;
}): ApprovalRec => {
  if (a.action !== "publish" && a.action !== "rollback") throw new Error(`site_media_approvals.action 不合法：${a.action}`);
  return {
    action: a.action, slotKey: a.slotKey, targetVersionId: a.targetVersionId, contentHash: a.contentHash, generation: a.generation,
    environment: a.environment, keyId: a.keyId, nonce: a.nonce, issuedAt: a.issuedAt, expiresAt: a.expiresAt,
    decisionRef: a.decisionRef, approver: a.approver, signature: a.signature,
  };
};

/** 傳給入口函式的核定 JSON（時間為標準 ISO，與簽章訊息一致）。 */
const approvalJson = (a: ApprovalRec) => JSON.stringify({ ...a, issuedAt: a.issuedAt.toISOString(), expiresAt: a.expiresAt.toISOString() });

async function evidence(db: Db, slotKey: string, versionId: string): Promise<PublishEvidence[]> {
  const rows = await db.siteMediaAudit.findMany({
    where: { slotKey, toVersionId: versionId, action: { in: ["published", "rolled_back"] }, approvalId: { not: null } },
    include: { approval: true },
  });
  return rows.flatMap((r) =>
    r.approval ? [{ action: r.action as "published" | "rolled_back", sourceVersionId: r.sourceVersionId, approval: toApproval(r.approval) }] : [],
  );
}

type EntryRow = { lockVersion: number; publishGeneration: number };
const entryResult = (rows: EntryRow[]): PublishResult => {
  if (rows.length !== 1) throw new Error("entry returned no result");
  return { lockVersion: Number(rows[0].lockVersion), publishGeneration: Number(rows[0].publishGeneration) };
};

function txApi(db: Prisma.TransactionClient): SiteMediaTx {
  return {
    async lockSlot(slotKey) {
      await db.$executeRaw`SELECT site_media_ensure_slot(${slotKey})`; // 函式回傳 void：用 executeRaw（queryRaw 無法反序列化 void 欄，CI PG-04 實測）
      const rows = await db.$queryRaw<SlotRec[]>`SELECT "slotKey", "draftVersionId", "publishedVersionId", "publishGeneration", "lockVersion" FROM "site_media_slots" WHERE "slotKey" = ${slotKey} FOR UPDATE`;
      if (rows.length !== 1) throw new Error("slot lock failed");
      return toSlot(rows[0]);
    },
    async updateSlot(slotKey, patch) {
      await db.siteMediaSlot.update({ where: { slotKey }, data: { ...patch, updatedAt: new Date() } });
    },
    async getAsset(id) {
      return (await db.mediaAsset.findUnique({ where: { id } })) as AssetRec | null;
    },
    async insertAsset(a) {
      try {
        return (await db.mediaAsset.create({ data: a })) as AssetRec;
      } catch (e) {
        if (isUnique(e)) throw new DuplicateAssetError();
        throw e;
      }
    },
    async setProvenance(id, p) {
      await db.mediaAsset.update({ where: { id }, data: p });
    },
    async getVersion(id) {
      const v = await db.siteMediaVersion.findUnique({ where: { id } });
      return v ? toVersion(v) : null;
    },
    async findSubmitted(slotKey) {
      const v = await db.siteMediaVersion.findFirst({ where: { slotKey, status: "submitted" } });
      return v ? toVersion(v) : null;
    },
    async maxRevision(slotKey) {
      const r = await db.siteMediaVersion.aggregate({ where: { slotKey }, _max: { revision: true } });
      return r._max.revision ?? 0;
    },
    async insertVersion(v) {
      const created = await db.siteMediaVersion.create({
        data: { ...v, metadata: v.metadata as unknown as Prisma.InputJsonValue },
      });
      return toVersion(created);
    },
    async setVersionStatus(id, status) {
      await db.siteMediaVersion.update({ where: { id }, data: { status } });
    },
    publishEvidence: (slotKey, versionId) => evidence(db, slotKey, versionId),
    async insertAudit(a) {
      await db.siteMediaAudit.create({ data: a });
    },
    async publish(p) {
      try {
        return entryResult(await db.$queryRaw<EntryRow[]>`
          SELECT * FROM site_media_publish(${p.slotKey}, ${p.versionId}, ${p.expectedLock}::int, ${p.expectedGeneration}::int,
            ${approvalJson(p.approval)}::jsonb, ${randomUUID()}, ${randomUUID()}, ${p.actor})`);
      } catch (e) {
        return mapEntryError(e);
      }
    },
    async rollback(p) {
      const copyId = randomUUID();
      try {
        const r = entryResult(await db.$queryRaw<EntryRow[]>`
          SELECT * FROM site_media_rollback(${p.slotKey}, ${p.sourceVersionId}, ${p.expectedLock}::int, ${p.expectedGeneration}::int,
            ${approvalJson(p.approval)}::jsonb, ${randomUUID()}, ${copyId}, ${randomUUID()}, ${p.actor})`);
        return { ...r, versionId: copyId };
      } catch (e) {
        return mapEntryError(e);
      }
    },
    async takedown(p) {
      try {
        return entryResult(await db.$queryRaw<EntryRow[]>`
          SELECT * FROM site_media_takedown(${p.slotKey}, ${p.expectedLock}::int, ${randomUUID()}, ${p.actor}, ${p.reason})`);
      } catch (e) {
        return mapEntryError(e);
      }
    },
  };
}

async function versionWithAsset(db: Db, versionId: string) {
  const v = await db.siteMediaVersion.findUnique({ where: { id: versionId }, include: { asset: true } });
  if (!v) return null;
  const { asset, ...rest } = v;
  return { version: toVersion(rest), asset: asset as AssetRec };
}

export const prismaSiteMediaStore: SiteMediaStore = {
  transaction: (fn) => prisma.$transaction((tx) => fn(txApi(tx)), { timeout: 20_000 }),
  readPublished: (slotKey) =>
    prisma.$transaction(
      async (tx) => {
        const slot = await tx.siteMediaSlot.findUnique({ where: { slotKey } });
        if (!slot?.publishedVersionId) return null;
        const r = await versionWithAsset(tx, slot.publishedVersionId);
        if (!r) return null;
        const ev = await evidence(tx, slotKey, r.version.id);
        return { ...r, event: ev[0] ?? null };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 5_000 },
    ),
  async readSlot(slotKey) {
    const slot = await prisma.siteMediaSlot.findUnique({ where: { slotKey } });
    const get = async (id: string | null | undefined) => {
      if (!id) return null;
      const v = await prisma.siteMediaVersion.findUnique({ where: { id } });
      return v ? toVersion(v) : null;
    };
    return { slot: slot ? toSlot(slot) : null, draft: await get(slot?.draftVersionId), published: await get(slot?.publishedVersionId) };
  },
  readVersionWithAsset: (versionId) => versionWithAsset(prisma, versionId),
  async approvalKeys() {
    const rows = await prisma.siteMediaApprovalKey.findMany();
    return rows.map((k) => ({ keyId: k.keyId, publicKey: k.publicKey, activatedAt: k.activatedAt, retiredAt: k.retiredAt, revokedAt: k.revokedAt }));
  },
};
