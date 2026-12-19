import bcrypt from "bcryptjs";
import type { Prisma } from "../../../generated/prisma/client";
import { prisma } from "../../shared/db/prisma";

const hour = 60 * 60 * 1000;
export const resetLifetime = hour;
export const credentialPattern = /^[0-9a-f]{64}$/;
type Members = Pick<Prisma.TransactionClient, "member">;

// 唯一簽發點是 register 的 member.create，createdAt 由資料庫同筆產生。
// 若新增重發或匯入，須先改用獨立簽發時間。兩種憑證均不是唯一索引，歧義時拒絕。
export async function verifyEmail(token: string, db: Members = prisma) {
  if (!credentialPattern.test(token)) return false;
  const rows = await db.member.findMany({ where: { verifyToken: token }, select: { id: true }, take: 2 });
  if (rows.length !== 1) return false;
  const now = Date.now();
  const result = await db.member.updateMany({
    where: {
      id: rows[0].id, isVerified: false, verifyToken: token,
      createdAt: { gt: new Date(now - 24 * hour), lte: new Date(now) },
    },
    data: { isVerified: true, verifyToken: null },
  });
  return result.count === 1;
}

export async function resetPassword(token: string, password: string, db: Members = prisma) {
  if (!credentialPattern.test(token)) return false;
  const rows = await db.member.findMany({
    where: { resetToken: token }, select: { id: true, resetTokenExp: true }, take: 2,
  });
  if (rows.length !== 1 || !rows[0].resetTokenExp || rows[0].resetTokenExp.getTime() <= Date.now()) return false;
  const passwordHash = await bcrypt.hash(password, 12);
  // 預查只省去無效輸入的雜湊成本。耗時運算之後，由同一條寫入指令再次比對、消耗。
  const result = await db.member.updateMany({
    where: { id: rows[0].id, resetToken: token, resetTokenExp: { gt: new Date(Date.now()) } },
    data: { passwordHash, resetToken: null, resetTokenExp: null },
  });
  return result.count === 1;
}
