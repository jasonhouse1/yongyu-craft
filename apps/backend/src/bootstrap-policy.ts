import "dotenv/config";
import { startupPolicy } from "./shared/startup-policy";

// server.ts 的第一個相依模組，先於會員驗證、資料庫與輪詢器初始化。
export const execution = startupPolicy(process.env, process.argv.includes("--development"));
