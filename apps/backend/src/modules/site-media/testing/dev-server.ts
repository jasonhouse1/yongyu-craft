/**
 * WO-HERO-SLOT-01 · G2-R4 C 段：本機隔離啟動器（只供後台對位工具開發／視覺驗收）。
 *
 * - 只綁 127.0.0.1；NODE_ENV=production 或有 DATABASE_URL 時拒絕啟動（不碰任何資料庫）。
 * - 記憶體版位庫＋暫存私有素材目錄（每次啟動全新）；固定測試身分 user:test-editor。
 * - 後台金鑰為本機假值，只在此程序內設定；不讀任何 .env。
 * - 不得被正式組裝引用（production-assembly.test.ts 守門）。
 *
 * 啟動：pnpm --filter backend exec tsx src/modules/site-media/testing/dev-server.ts
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import cors from "cors";
import express from "express";
import { fsPrivateMediaStore, privateAssetSource, sharpSanitizer } from "../private-media";
import { buildSiteMediaRouters } from "../site-media.controller";
import { createSiteMediaService } from "../site-media.service";
import { MemoryStore } from "./memory-store";
import { TEST_EDITOR } from "./test-identity";

export const DEV_ADMIN_KEY = "hero-dev-local-only";
const HOST = "127.0.0.1";
const PORT = Number(process.env.HERO_DEV_PORT ?? 3100);
const FRONTEND_ORIGINS = ["http://localhost:3001", "http://127.0.0.1:3001"];

if (process.env.NODE_ENV === "production" || process.env.DATABASE_URL) {
  console.error("hero dev-server 拒絕啟動：只允許在無資料庫連線的本機開發環境執行");
  process.exit(1);
}
process.env.ADMIN_SECRET_KEY = DEV_ADMIN_KEY;

const dir = mkdtempSync(path.join(tmpdir(), "yy-hero-dev-"));
const media = { store: fsPrivateMediaStore(dir), sanitize: sharpSanitizer() };
const svc = createSiteMediaService({
  store: new MemoryStore(),
  assets: privateAssetSource(media.store),
  media,
  environment: null, // 發布／回退在 C 段停用
  readsEnabled: true,
  writesEnabled: true,
});
const routers = buildSiteMediaRouters(svc, async () => TEST_EDITOR);

const app = express();
app.use(cors({ origin: FRONTEND_ORIGINS, allowedHeaders: ["Content-Type", "x-admin-key"] }));
app.use(express.json());
app.use("/api/admin/site-media", routers.admin);
app.use("/api/site-media", routers.pub);

app.listen(PORT, HOST, () => {
  console.log(`hero dev-server http://${HOST}:${PORT}（記憶體庫、暫存素材 ${dir}、測試身分 ${TEST_EDITOR.id}）`);
});
