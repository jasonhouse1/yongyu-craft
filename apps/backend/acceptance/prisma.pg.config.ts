import { defineConfig } from "prisma/config";

// Windows 的 Prisma engine 需要 datasource 參數。空庫與 schema diff 不連線。
export default defineConfig({
  schema: "../prisma/schema.prisma",
  datasource: { url: "postgresql://schema_only@127.0.0.1:1/schema_only" },
});
