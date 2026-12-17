import { defineConfig } from "vitest/config";

export default defineConfig({
  // 不載入開發或正式設定。整合驗收腳本也不屬於單元測試。
  envDir: "./tests/unused-config",
  test: { include: ["tests/**/*.test.ts"], pool: "threads", maxWorkers: 1, minWorkers: 1 },
});
