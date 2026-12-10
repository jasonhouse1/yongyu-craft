/**
 * WO-HERO-SLOT-01 · B：SiteMediaStore 的 Prisma 實作。
 * - 每個寫入流程一個互動式交易；版位列以 SELECT … FOR UPDATE 鎖定，同版位交易序列化。
 * - nonce／storageKey 唯一衝突（P2002）轉成領域錯誤。
 * 狀態：**未在任何資料庫執行（NOT_RUN）**；表尚未建立前不得開啟寫入（writesEnabled 預設關閉）。
 */
import { Prisma } from "../../../generated/prisma/client";
import { prisma } from "../../shared/db/prisma";
import type { HeroMetadata } from "./hero-slot.contract";
import {
  DuplicateAssetError,
  NonceConflictError,
  type AssetRec,
  type SiteMediaStore,
  type SiteMediaTx,
  type SlotRec,
  type VersionRec,
} from "./store";

type Db = Prisma.TransactionClient | typeof prisma;

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

const toVersion = (v: {
  id: string; slotKey: string; revision: number; kind: string; assetId: string; assetHash: string; contractVersion: string;
  alt: string; metadata: unknown; contentHash: string; status: string; createdBy: string; createdAt: Date;
}): VersionRec => ({ ...v, kind: "image", metadata: v.metadata as HeroMetadata, status: v.status as VersionRec["status"] });

const toSlot = (s: { slotKey: string; draftVersionId: string | null; publishedVersionId: string | null; lockVersion: number }): SlotRec => ({
  slotKey: s.slotKey, draftVersionId: s.draftVersionId, publishedVersionId: s.publishedVersionId, lockVersion: s.lockVersion,
});

function txApi(db: Prisma.TransactionClient): SiteMediaTx {
  return {
    async lockSlot(slotKey) {
      await db.$executeRaw`INSERT INTO "site_media_slots" ("slotKey", "lockVersion", "updatedAt") VALUES (${slotKey}, 0, NOW()) ON CONFLICT ("slotKey") DO NOTHING`;
      const rows = await db.$queryRaw<SlotRec[]>`SELECT "slotKey", "draftVersionId", "publishedVersionId", "lockVersion" FROM "site_media_slots" WHERE "slotKey" = ${slotKey} FOR UPDATE`;
      if (rows.length !== 1) throw new Error("slot lock failed");
      return toSlot(rows[0]);
    },
    async updateSlot(slotKey, patch) {
      await db.siteMediaSlot.update({ where: { slotKey }, data: patch });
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
    async wasEverPublished(slotKey, versionId) {
      const n = await db.siteMediaAudit.count({ where: { slotKey, toVersionId: versionId, action: { in: ["published", "rolled_back"] } } });
      return n > 0;
    },
    async insertApproval(a) {
      try {
        return (await db.siteMediaApproval.create({ data: a })).id;
      } catch (e) {
        if (isUnique(e)) throw new NonceConflictError();
        throw e;
      }
    },
    async insertAudit(a) {
      await db.siteMediaAudit.create({ data: a });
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
  async readPublished(slotKey) {
    const slot = await prisma.siteMediaSlot.findUnique({ where: { slotKey } });
    return slot?.publishedVersionId ? versionWithAsset(prisma, slot.publishedVersionId) : null;
  },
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
};
