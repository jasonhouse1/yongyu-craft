import { defineConfig } from "vitest/config";

// 明確選擇此設定仍須另有核准開關。一般 pnpm test 不會載入本套件。
export default defineConfig({
  envDir: "./acceptance/unused-config",
  test: { include: [process.env.YY_VERSION_CHECK ? "acceptance/versions.pg.ts" : "acceptance/inquiry.pg.ts"], testTimeout: 120000, pool: "threads", maxWorkers: 1, minWorkers: 1 },
});
