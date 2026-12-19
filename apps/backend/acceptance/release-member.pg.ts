import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { expect, vi } from "vitest";
import type { Prisma } from "../generated/prisma/client";
import { prisma } from "../src/shared/db/prisma";
import { resetPassword, verifyEmail } from "../src/modules/member/member-credentials";

type Gate = { beforeMemberUpdate?: () => Promise<void> };

// 必須兩邊都預查通過，且分屬不同資料庫程序，才同時放行真正的條件更新。
async function race(gate: Gate, label: string, consume: (tx: Prisma.TransactionClient, index: number) => Promise<boolean>) {
  const pids = new Set<number>();
  let writers = 0;
  let open!: () => void;
  const ready = new Promise<void>(resolve => { open = resolve; });
  gate.beforeMemberUpdate = async () => {
    writers++;
    if (writers === 2) open();
    await ready;
    if (writers !== 2 || pids.size !== 2) throw Error("未觀測到兩條並行寫入連線");
  };
  const timeout = setTimeout(open, 10000);
  const results = await Promise.all([0, 1].map(index => prisma.$transaction(async tx => {
    const [row] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
    pids.add(row.pid);
    return consume(tx, index);
  }, { timeout: 15000, isolationLevel: "ReadCommitted" }))).finally(() => {
    clearTimeout(timeout);
    open();
    gate.beforeMemberUpdate = undefined;
  });
  expect(pids.size).toBe(2);
  expect(writers).toBe(2);
  expect(results.filter(Boolean)).toHaveLength(1);
  console.log(label, "資料庫連線", pids.size, "成功", results.filter(Boolean).length, "拒絕", results.filter(v => !v).length);
  return results.indexOf(true);
}

export async function checkMember(gate: Gate) {
  const now = Date.now();
  const hour = 3600000;
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  const create = async (offset: number) => {
    const verifyToken = randomBytes(32).toString("hex");
    const resetToken = randomBytes(32).toString("hex");
    const { id } = await prisma.member.create({
      data: {
        email: randomUUID() + "@example.invalid", passwordHash: randomUUID(), verifyToken, resetToken,
        createdAt: new Date(now - 24 * hour + offset), resetTokenExp: new Date(now + offset),
      }, select: { id: true },
    });
    return { id, verifyToken, resetToken };
  };
  try {
    for (const offset of [0, -1]) {
      const row = await create(offset);
      expect(await verifyEmail(row.verifyToken)).toBe(false);
      expect(await resetPassword(row.resetToken, randomUUID())).toBe(false);
      expect(await prisma.member.count({ where: {
        id: row.id, isVerified: false, verifyToken: row.verifyToken, resetToken: row.resetToken,
      } })).toBe(1);
    }
    const row = await create(1);
    await race(gate, "MEM-02", tx => verifyEmail(row.verifyToken, tx));
    expect(await verifyEmail(row.verifyToken)).toBe(false);
    const choices = [randomUUID(), randomUUID()];
    const winner = await race(gate, "MEM-04", (tx, i) => resetPassword(row.resetToken, choices[i], tx));
    expect(await resetPassword(row.resetToken, randomUUID())).toBe(false);
    const member = await prisma.member.findUniqueOrThrow({
      where: { id: row.id }, select: { passwordHash: true, isVerified: true, verifyToken: true, resetToken: true, resetTokenExp: true },
    });
    expect(member.isVerified && !member.verifyToken && !member.resetToken && !member.resetTokenExp).toBe(true);
    expect(await bcrypt.compare(choices[winner], member.passwordHash)).toBe(true);
    expect(await bcrypt.compare(choices[1 - winner], member.passwordHash)).toBe(false);
    console.log("MEM-01／03／04 到期前 1 毫秒可用，等於及超過期限拒絕，重播拒絕，僅勝方生效");
  } finally {
    clock.mockRestore();
  }
}
