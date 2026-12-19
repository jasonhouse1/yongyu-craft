import { expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client";
import { createMediaAccess } from "../src/modules/work/media-access";
import { mediaRevision, publishMediaRevision } from "../src/modules/work/media-authority";

vi.mock("../src/shared/db/prisma", () => ({ prisma: {} }));

const url = "/media/00000000-0000-4000-8000-000000000031.webp";
const alias = url.replace("31.webp", "32.webp");
const sha256 = "c".repeat(64);
const at = "2020-01-01T00:00:00.000Z";
const grant = { workId: "one", url, sha256, kind: "image", scope: "public-work", approvedAt: at, approvedBy: "合成測試" };
const first = { version: 1, revision: 1, approvals: [grant, { ...grant, url: alias }], withdrawals: [] };
const second = { ...first, revision: 2, withdrawals: [{ url, sha256, withdrawnAt: at, reason: "合成測試" }] };
const row = { id: "one", coverImage: url, images: [{ url: alias }], status: "published" };
const hidden = { coverImage: "", images: [] };

function setup() {
  const history: ReturnType<typeof mediaRevision>["binding"][] = [];
  const tx = {
    $queryRaw: vi.fn(async () => history.slice(0, 2)),
    $executeRaw: async () => 1,
    snapshotSequence: { create: ({ data }: { data: typeof history[number] }) => history.unshift(data) },
    work: { findMany: vi.fn(async () => [row]) },
  };
  const db = { $transaction: (run: (db: typeof tx) => Promise<unknown>) => run(tx) } as unknown as PrismaClient;
  return { db, tx, history };
}

it("MR-05 主庫空白、失聯、同版異摘要、重啟、斷號及同版雙頭都不得放行", async () => {
  const { db, tx, history } = setup();
  const old = createMediaAccess(first, db);
  const refuse = async (replica: typeof old) => {
    expect(await replica.resolve(url)).toBeUndefined();
    expect((await replica.projector())(row)).toEqual(hidden);
  };
  await refuse(old);
  await publishMediaRevision(db, null, first);
  expect(await old.resolve(url)).toEqual({ sha256 });
  expect((await old.projector())(row).coverImage).toBe(url + "?v=" + sha256);
  await refuse(createMediaAccess({ ...first, approvals: [grant] }, db));
  await refuse(createMediaAccess({ ...first, revision: undefined }, db));
  tx.$queryRaw.mockRejectedValueOnce(Error("離線")).mockRejectedValueOnce(Error("離線"));
  await refuse(old);
  expect(await createMediaAccess(first, db).resolve(alias)).toEqual({ sha256 });
  await publishMediaRevision(db, first, second);
  for (const replica of [old, createMediaAccess(first, db), createMediaAccess(second, db),
    createMediaAccess({ ...first, revision: 2 }, db)]) {
    await refuse(replica);
    expect(await replica.resolve(alias)).toBeUndefined();
  }
  const third = { ...first, revision: 3 };
  history.splice(0, 1, mediaRevision(third).binding);
  await refuse(createMediaAccess(third, db));
  history.unshift(mediaRevision(third).binding);
  await refuse(createMediaAccess(third, db));
});

it("MR-09 發行只可逐版追加，保留撤回與關聯撤銷，禁止自動初始化與用較大版號復活", async () => {
  const { db, history } = setup();
  await publishMediaRevision(db, null, first);
  await expect(publishMediaRevision(db, null, first)).rejects.toThrow("STALE");
  await expect(publishMediaRevision(db, first, { ...second, revision: 3 })).rejects.toThrow("ORDER");
  await expect(publishMediaRevision(db, first, { ...second, approvals: [] })).rejects.toThrow("REWRITTEN");
  await expect(publishMediaRevision(db, first, { ...second, approvals: [grant, grant] })).rejects.toThrow("INVALID");
  await expect(publishMediaRevision(db, first, {
    ...second, withdrawals: [{ ...second.withdrawals[0], sha256: "d".repeat(64) }],
  })).rejects.toThrow("MISMATCH");
  await expect(publishMediaRevision(db, { ...first, approvals: [] }, second)).rejects.toThrow("STALE");
  const revoked = { ...second, approvals: [{ ...grant, revokedAt: at }, first.approvals[1]] };
  await publishMediaRevision(db, first, revoked);
  await expect(publishMediaRevision(db, revoked, { ...first, revision: 3 })).rejects.toThrow("WITHDRAWAL_LOST");
  await expect(publishMediaRevision(db, revoked, { ...second, revision: 3 })).rejects.toThrow("REWRITTEN");
  const third = { ...revoked, revision: 3, approvals: [...revoked.approvals, { ...grant, workId: "two" }] };
  await publishMediaRevision(db, revoked, third);
  expect(history.map(item => item.currentSeq)).toEqual([3n, 2n, 1n]);
  expect(await createMediaAccess(third, db).resolve(alias)).toBeUndefined();
});
