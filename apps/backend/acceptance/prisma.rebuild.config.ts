import { defineConfig, env } from "prisma/config";

// 僅接受 rebuild-migrations.mjs 產生的識別碼，不能從環境指定任意 URL。
const id = env("YY_M3_ID");
const password = env("YY_M3_PASSWORD");
const target = env("YY_M3_TARGET");
if (!/^[a-f0-9]{16}$/.test(id) || !/^[a-f0-9]{64}$/.test(password) ||
    !["fresh", "init", "upgrade"].includes(target)) {
  throw Error("AP-R23 隔離驗收參數不符");
}

const prefix = `yy_m3_${id}`;
// fresh 沿用 C4-A 的固定身分與空庫保護，不接受外部傳入庫名。
const url = (database: string) =>
  `postgresql://yy_r5_test:${password}@127.0.0.1:54329/${database}?schema=public&sslmode=disable`;

export default defineConfig({
  schema: "../prisma/schema.prisma",
  migrations: {
    // 升級測試先只讓 Prisma 看見原始 init 的逐位元副本。
    path: target === "init" ? `../../../.hub/${prefix}` : "../prisma/migrations",
  },
  datasource: {
    url: url(target === "fresh" ? "yongyu_r5_acceptance" : `${prefix}_upgrade`),
    shadowDatabaseUrl: url(`${prefix}_shadow`),
  },
});
