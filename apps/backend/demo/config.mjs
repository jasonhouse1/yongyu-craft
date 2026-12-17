import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

export const backend = fileURLToPath(new URL("../", import.meta.url));
export const frontend = fileURLToPath(new URL("../../frontend/", import.meta.url));
export const state = fileURLToPath(new URL("../../../.hub/demo-1218/", import.meta.url));
export const host = "127.0.0.1";
export const pgPort = 54329;
export const database = "yongyu_demo_1218";
export const role = "yongyu_demo_1218";
export const api = "http://127.0.0.1:3000";
export const site = "http://127.0.0.1:3001";
export const inbox = "http://127.0.0.1:3012";
export const memberEmail = "member-demo-1218@example.test";
export const studioEmail = "studio-demo-1218@example.test";
const random = () => randomBytes(32).toString("hex");

export function localEnv(directory = state) {
  const env = Object.fromEntries(
    ["Path", "SystemRoot", "ComSpec", "PATHEXT", "WINDIR", "ProgramFiles", "ProgramFiles(x86)"]
      .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]),
  );
  return { ...env, TEMP: directory, TMP: directory, TMPDIR: directory,
    CHECKPOINT_DISABLE: "1", PRISMA_HIDE_UPDATE_MESSAGE: "1", NEXT_TELEMETRY_DISABLED: "1" };
}

export function credentials(create = false) {
  mkdirSync(state, { recursive: true });
  const config = join(state, "runtime.json");
  const accounts = join(state, "accounts.md");
  if (create && !existsSync(config) && !existsSync(accounts)) {
    writeFileSync(accounts, [
      "# 測試用帳號", "", "- 後台 Admin Key `" + random() + "`",
      "- 會員 Email `" + memberEmail + "`",
      "- 會員密碼 `" + random() + "`", "",
    ].join("\n"), { flag: "wx", mode: 0o600 });
    writeFileSync(config, JSON.stringify({ dbPassword: random(), jwt: random() }), { flag: "wx", mode: 0o600 });
  }
  const { dbPassword, jwt } = JSON.parse(readFileSync(config, "utf8"));
  const [adminKey, password] = [...readFileSync(accounts, "utf8").matchAll(/`([0-9a-f]{64})`/g)].map(match => match[1]);
  if (![dbPassword, jwt, adminKey, password].every(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value))) {
    throw Error("INVALID_DEMO_STATE");
  }
  return { dbPassword, jwt, adminKey, password };
}

export function safeError(error) {
  return [error?.code, error?.message].find(value => typeof value === "string" && /^[A-Z0-9_]{2,80}$/.test(value)) ?? "DEMO_FAILED";
}
