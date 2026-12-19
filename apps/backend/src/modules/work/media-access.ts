import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import { prisma } from "../../shared/db/prisma";
import { createMediaGate } from "./media-authority";
import ledger from "./media-approvals.json";
import { createMediaPolicy, mediaSelect } from "./public-media";

// 共用既有 pg 預設十槽，每次查核最多一條連線。DTO 與檔案查核共用六槽，不在應用層排隊。
export const mediaParallel = 6;
export const mediaBusy = Symbol("MEDIA_BUSY");
const hide = createMediaPolicy(null).project;

export function createMediaAccess(source: unknown, db: PrismaClient) {
  const gate = createMediaGate(source);
  let active = 0;

  async function read<T>(query: (tx: Prisma.TransactionClient) => Promise<T>) {
    if (active >= mediaParallel) return mediaBusy;
    active++;
    try {
      return await db.$transaction(async tx => {
        // 限制等鎖與慢查詢，不放寬資料庫原有的更短限制。只影響本交易。
        await tx.$executeRaw`
          SELECT set_config('statement_timeout', '3000', true) FROM pg_settings
          WHERE name = 'statement_timeout' AND (setting::bigint = 0 OR setting::bigint > 3000)`;
        return query(tx);
      }, { isolationLevel: "ReadCommitted" });
    } catch {
      console.error("MEDIA_CHECK_FAILED");
      return undefined;
    } finally {
      // HTTP 斷線不能提前釋放，須等底層交易完成或回滾。
      active--;
    }
  }

  return {
    async projector() {
      if (!gate.hasGrants) return hide;
      const project = await read(gate.projector);
      return typeof project === "function" ? project : hide;
    },
    async resolve(url: string) {
      if (!gate.hasCandidate(url)) return;
      return read(tx => gate.resolve(tx, url, ids => tx.work.findMany({
        where: { id: { in: ids }, status: "published" }, select: mediaSelect,
      })));
    },
  };
}

export const publicMedia = createMediaAccess(ledger, prisma);
