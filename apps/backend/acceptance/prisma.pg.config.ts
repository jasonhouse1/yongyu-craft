import { defineConfig, env } from "prisma/config";

// 用既有 schema 與 migrations，跳過一般設定的 dotenv。
export default defineConfig({
  schema: "../prisma/schema.prisma",
  migrations: { path: "../prisma/migrations" },
  datasource: { url: env("DATABASE_URL") },
});
