import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { startupPolicy } from "../src/shared/startup-policy";

const rate = { max: 1, windowMs: 60000 };
const policy = {
  version: 1, operations: { ADMIN_READ: rate, ADMIN_WRITE: rate, REVIEW_RATE: rate },
  reviewParallel: 1, submitParallel: 1, submitTotal: rate, authTotal: rate, loginAccount: rate,
};
const budgets = {
  SHUTDOWN_GRACE_MS: "10000", SHUTDOWN_CLOSE_BUDGET_MS: "1000", INQUIRY_DELIVERY_MS: "3000",
  INQUIRY_ACK_AND_MARGIN_MS: "2000", PLATFORM_TERMINATION_MS: "12000", SHUTDOWN_SAFETY_MARGIN_MS: "2000",
};
const production = { NODE_ENV: "production", INQUIRY_LIMIT_POLICY: JSON.stringify(policy) };
const valid = { ...production, ...budgets };

it("僅明確開發命令可略過，正式模式不可藉命令列降級", () => {
  expect(startupPolicy({}, true)).toEqual({ isDev: true });
  expect(() => startupPolicy({}, false)).toThrow("LIMIT_POLICY_INVALID");
  expect(() => startupPolicy({ NODE_ENV: "production" }, true)).toThrow("LIMIT_POLICY_INVALID");
  expect(startupPolicy(valid, false).policy).toEqual(policy);
});

it("逐一拒絕限流政策缺欄、錯型、溢位與未知欄位", () => {
  for (const key of Object.keys(policy)) {
    const value = { ...policy, [key]: undefined };
    expect(() => startupPolicy({ ...valid, INQUIRY_LIMIT_POLICY: JSON.stringify(value) }, false)).toThrow("LIMIT_POLICY_INVALID");
  }
  for (const invalid of ["1", null, -1, 0, 1.1, 2147483648, undefined]) {
    for (const field of ["max", "windowMs"]) {
      const rule = { ...rate, [field]: invalid };
      for (const patch of [
        ...Object.keys(policy.operations).map(name => ({ operations: { ...policy.operations, [name]: rule } })),
        ...["loginAccount", "authTotal", "submitTotal"].map(name => ({ [name]: rule })),
        { extra: true }, { reviewParallel: invalid }, { submitParallel: invalid },
      ]) {
        const raw = JSON.stringify({ ...policy, ...patch });
        expect(() => startupPolicy({ ...valid, INQUIRY_LIMIT_POLICY: raw }, false)).toThrow("LIMIT_POLICY_INVALID");
      }
    }
  }
});

it("期限全缺、部分、非十進位、溢位與三組不等式邊界", () => {
  const parse = (patch: NodeJS.ProcessEnv) => startupPolicy({ ...valid, ...patch }, false);
  expect(() => startupPolicy(production, false)).toThrow("SHUTDOWN_POLICY_INVALID");
  for (const key of Object.keys(budgets)) {
    for (const value of [undefined, "", "0", "-1", " 1", "1e1", "0x1", "1.1", "2147483648"]) {
      expect(() => parse({ [key]: value })).toThrow("SHUTDOWN_POLICY_INVALID");
    }
  }
  expect(parse({}).budget?.graceMs).toBe(10000); // G = P - M
  expect(() => parse({ PLATFORM_TERMINATION_MS: "11999" })).toThrow("SHUTDOWN_POLICY_INVALID");
  expect(() => parse({ SHUTDOWN_GRACE_MS: "6000" })).toThrow("SHUTDOWN_POLICY_INVALID");
  expect(parse({ SHUTDOWN_GRACE_MS: "6001" }).budget?.graceMs).toBe(6001);
  const long = { SHUTDOWN_GRACE_MS: "400000", PLATFORM_TERMINATION_MS: "500000" };
  expect(() => parse({ ...long, INQUIRY_DELIVERY_MS: "298000" })).toThrow("SHUTDOWN_POLICY_INVALID");
  expect(parse({ ...long, INQUIRY_DELIVERY_MS: "297999" }).budget?.deliveryMs).toBe(297999);
});

it("正式入口子程序在監聽前失敗，完整時實際讀、寫、驗證桶各回 429", () => {
  const launch = (env: NodeJS.ProcessEnv) => {
    const clean: NodeJS.ProcessEnv = {
      PORT: "0", DOTENV_CONFIG_PATH: "./tests/unused-config/none", TSX_DISABLE_CACHE: "1",
      DATABASE_URL: "postgresql://dummy@127.0.0.1:1/dummy", ...env,
    };
    for (const key of ["Path", "SystemRoot", "ComSpec", "PATHEXT", "TEMP", "TMP", "WINDIR"]) clean[key] = process.env[key];
    return spawnSync(process.execPath, ["--import", "tsx", "--import", "./tests/startup-probe.mjs", "src/server.ts"], {
      env: clean, windowsHide: true, timeout: 20_000, encoding: "utf8",
    });
  };
  for (const [env, code] of [
    [{ NODE_ENV: "production" }, "LIMIT_POLICY_INVALID"],
    [{ ...valid, INQUIRY_LIMIT_POLICY: "{" }, "LIMIT_POLICY_INVALID"],
    [{ ...valid, INQUIRY_LIMIT_POLICY: '{"version":1}' }, "LIMIT_POLICY_INVALID"],
    [{ ...valid, NODE_ENV: "development" }, "LIMIT_POLICY_INVALID"],
    [production, "SHUTDOWN_POLICY_INVALID"],
    [{ ...production, SHUTDOWN_GRACE_MS: "1" }, "SHUTDOWN_POLICY_INVALID"],
    [{ ...valid, PLATFORM_TERMINATION_MS: "10000" }, "SHUTDOWN_POLICY_INVALID"],
  ] as const) {
    const child = launch(env);
    expect(child.status).toBe(1);
    expect(child.stderr.includes("Error: " + code)).toBe(true);
    expect(child.stdout).not.toContain("PROBE_LISTEN");
  }
  const ready = launch(valid);
  expect(ready.status).toBe(0);
  expect(ready.stdout).toContain("PROBE_HTTP 400,429,400,429,401,429");
}, 180000);
