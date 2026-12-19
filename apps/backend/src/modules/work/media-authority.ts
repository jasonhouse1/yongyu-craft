import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import { createMediaPolicy, mediaLedger } from "./public-media";

// 每次發行新增一個獨立的快照範圍。只有受控發行者可寫，服務啟動及讀取均不得自動登記。
const prefix = "media-public:v1:";
type Reader = Pick<Prisma.TransactionClient, "$queryRaw">;
type Binding = { scope: string; currentSeq: bigint };
const denied = createMediaPolicy(null);

export function mediaRevision(source: unknown) {
  const ledger = mediaLedger.required().parse(source);
  // Zod 依宣告順序重建欄位。陣列順序屬於經核准的內容，不自行排序或去重。
  const digest = createHash("sha256").update(JSON.stringify(ledger)).digest("hex");
  const binding = { scope: prefix + digest, currentSeq: BigInt(ledger.revision) };
  return { ledger, binding };
}

async function latest(db: Reader) {
  const rows = await db.$queryRaw<Binding[]>`
    SELECT "scope", "currentSeq" FROM "snapshot_sequences"
    WHERE "scope" LIKE ${prefix + "%"} AND NOT pg_is_in_recovery()
    ORDER BY "currentSeq" DESC LIMIT 2`;
  const [head, previous] = rows;
  if (head && (head.currentSeq < 1n || head.currentSeq !== (previous?.currentSeq ?? 0n) + 1n)) {
    throw Error("MEDIA_REVISION_AMBIGUOUS");
  }
  return head;
}

function same(actual: Binding | undefined, expected: Binding) {
  return actual?.currentSeq === expected.currentSeq && actual.scope === expected.scope;
}

// 只供已核准的離線發行程序呼叫。不得由 HTTP、開機、讀取失敗或回退自動觸發。
export async function publishMediaRevision(db: PrismaClient, previous: unknown, next: unknown) {
  const before = previous === null ? undefined : mediaRevision(previous);
  const after = mediaRevision(next);
  if (after.ledger.revision !== (before?.ledger.revision ?? 0) + 1) throw Error("MEDIA_REVISION_ORDER");
  const retained = new Set(after.ledger.withdrawals.map(row => JSON.stringify(row)));
  const grants = new Map<string, typeof after.ledger.approvals[number]>();
  const versions = new Map<string, string>();
  for (const row of after.ledger.approvals) {
    const id = JSON.stringify([row.workId, row.url]);
    if (grants.has(id) || (versions.has(row.url) && versions.get(row.url) !== row.sha256)
      || (row.kind === "image") !== row.url.endsWith(".webp")) throw Error("MEDIA_GRANT_INVALID");
    grants.set(id, row);
    versions.set(row.url, row.sha256);
  }
  for (const row of before?.ledger.withdrawals ?? []) {
    if (!retained.has(JSON.stringify(row))) throw Error("MEDIA_WITHDRAWAL_LOST");
  }
  for (const row of after.ledger.withdrawals) {
    if (versions.has(row.url) && versions.get(row.url) !== row.sha256) throw Error("MEDIA_WITHDRAWAL_MISMATCH");
  }
  // 不允許刪除舊授權後再加回。唯一可變欄位為首次填入的撤銷時間。
  for (const row of before?.ledger.approvals ?? []) {
    const grant = grants.get(JSON.stringify([row.workId, row.url]));
    if (!grant || JSON.stringify(grant) !== JSON.stringify({ ...row, revokedAt: row.revokedAt ?? grant.revokedAt })) {
      throw Error("MEDIA_GRANT_REWRITTEN");
    }
  }
  await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${prefix}, 0))`;
    const head = await latest(tx);
    if (before ? !same(head, before.binding) : head !== undefined) throw Error("MEDIA_REVISION_STALE");
    await tx.snapshotSequence.create({ data: after.binding });
  }, { isolationLevel: "ReadCommitted" });
}

// 候選只可縮小查詢，不代表授權。作品查詢結束後才讀取權威，以該次主庫快照為決策點。
export function createMediaGate(source: unknown) {
  const parsed = mediaLedger.required().safeParse(source);
  const local = parsed.success ? mediaRevision(parsed.data) : undefined;
  const policy = local ? createMediaPolicy(local.ledger) : denied;
  async function current(db: Reader) {
    return !!local && same(await latest(db), local.binding);
  }
  return {
    hasGrants: !!local?.ledger.approvals.length,
    hasCandidate: (url: string) => policy.candidates(url).length > 0,
    async projector(db: Reader) {
      return await current(db) ? policy.project : denied.project;
    },
    async resolve(db: Reader, url: string, load: Parameters<typeof policy.resolve>[1]) {
      const decision = await policy.resolve(url, load);
      return decision && await current(db) ? decision : undefined;
    },
  };
}
