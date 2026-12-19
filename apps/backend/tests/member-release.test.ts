import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createApplication } from "../src/application";
import { resetPassword, verifyEmail } from "../src/modules/member/member-credentials";

const stub = vi.hoisted(() => ({
  member: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), create: vi.fn(), update: vi.fn() },
  hash: vi.fn(), send: vi.fn(),
}));
vi.mock("../src/shared/db/prisma", () => ({ prisma: { member: stub.member } }));
vi.mock("../src/shared/auth/jwt", () => ({ JWT_SECRET: crypto.randomUUID() }));
vi.mock("bcryptjs", () => ({ default: { hash: stub.hash } }));
vi.mock("resend", () => ({ Resend: class { emails = { send: stub.send }; } }));

const { app, httpWork } = createApplication({ isDev: true, isStopping: () => false });
const server = app.listen(0, "127.0.0.1");
let base: string;
const email = "synthetic@example.invalid";
const makeToken = () => randomBytes(32).toString("hex");
const hour = 3600000;
const now = Date.now();
const logs: unknown[][] = [];
beforeAll(async () => {
  if (!server.listening) await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("驗收端口缺失");
  base = "http://127.0.0.1:" + address.port + "/api/member/";
});
afterAll(() => new Promise<void>(resolve => server.close(() => resolve())));
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("RESEND_API_KEY", randomUUID());
  vi.stubEnv("RESEND_FROM_EMAIL", "測試 <sender@example.invalid>");
  vi.stubEnv("FRONTEND_URL", "https://site.example.invalid");
  logs.length = 0;
  vi.spyOn(console, "error").mockImplementation((...args) => { logs.push(args); });
  stub.hash.mockResolvedValue(randomUUID());
  stub.member.findUnique.mockResolvedValue(null);
  stub.send.mockResolvedValue({ data: { id: randomUUID() }, error: null });
});
afterEach(async () => {
  await httpWork.drain();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const post = (path: string, data: object | string) => fetch(base + path, {
  method: "POST", redirect: "manual", headers: { "content-type": "application/json" },
  body: typeof data === "string" ? data : JSON.stringify(data),
});
const register = () => post("register", { email, password: randomUUID() });
const forgot = () => post("forgot-password", { email });
type Mutation = {
  where: { id: string; isVerified: boolean; createdAt: { gt: Date; lte: Date };
    verifyToken: string; resetToken: string; resetTokenExp: { gt: Date } };
  data: { isVerified: boolean; verifyToken: null; resetToken: null; resetTokenExp: null; passwordHash: string };
};

it("MEM-01／02／03 驗證含時間下界、未驗證及原憑證條件，並行僅一勝，舊連結相容", async () => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  const token = makeToken();
  stub.member.findMany.mockResolvedValue([{ id: "a" }]);
  for (const delta of [-1, 0, 1, 24 * hour + 1]) {
    let used = false;
    stub.member.updateMany.mockImplementation(({ where, data }: Mutation) => {
      const created = now - 24 * hour + delta;
      const valid = !used && where.id === "a" && where.isVerified === false && where.verifyToken === token
        && created > +where.createdAt.gt && created <= +where.createdAt.lte && data.isVerified && data.verifyToken === null;
      if (valid) used = true;
      return { count: valid ? 1 : 0 };
    });
    const pair = await Promise.all([verifyEmail(token), verifyEmail(token)]);
    expect(pair.filter(Boolean)).toHaveLength(delta === 1 ? 1 : 0);
    expect(await verifyEmail(token)).toBe(false);
  }
  stub.member.updateMany.mockResolvedValue({ count: 1 });
  const legacy = await fetch(base + "verify?token=" + token, { redirect: "manual" });
  expect(legacy.status).toBe(302);
  expect(legacy.headers.get("referrer-policy")).toBe("no-referrer");
  expect(legacy.headers.get("location")?.includes(token)).toBe(false);
  expect((await post("verify", { token })).status).toBe(200);
});

it("MEM-03 錯誤格式不查庫，未知及歧義憑證不得消耗", async () => {
  for (const token of ["", "wrong", "z".repeat(64), makeToken() + "a"]) {
    expect((await post("verify", { token })).status).toBe(400);
    expect((await post("reset-password", { token, password: randomUUID() })).status).toBe(400);
  }
  expect(stub.member.findMany.mock.calls.length).toBe(0);
  for (const rows of [[], [{ id: "a" }, { id: "b" }]]) {
    stub.member.findMany.mockResolvedValue(rows);
    expect(await verifyEmail(makeToken())).toBe(false);
    expect(await resetPassword(makeToken(), randomUUID())).toBe(false);
  }
  expect(stub.member.updateMany.mock.calls.length).toBe(0);
});

it("MEM-04 重設到期邊界、雜湊途中失效、同憑證並行與重播", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  const token = makeToken();
  for (const delta of [-1, 0, 1]) {
    const expires = new Date(now + delta);
    stub.member.findMany.mockResolvedValue([{ id: "a", resetTokenExp: expires }]);
    let used = false;
    stub.member.updateMany.mockImplementation(({ where, data }: Mutation) => {
      const valid = !used && where.id === "a" && where.resetToken === token && expires > where.resetTokenExp.gt
        && data.resetToken === null && data.resetTokenExp === null && !!data.passwordHash;
      if (valid) used = true;
      return { count: valid ? 1 : 0 };
    });
    const reset = () => resetPassword(token, randomUUID());
    const results = await Promise.all([reset(), reset()]);
    expect(results.filter(Boolean)).toHaveLength(delta > 0 ? 1 : 0);
    expect(await reset()).toBe(false);
    if (delta > 0) {
      used = false;
      stub.hash.mockImplementationOnce(async () => { clock.mockReturnValue(now + 1); return randomUUID(); });
      expect(await reset()).toBe(false);
      expect(used).toBe(false);
    }
  }
});

it("MEM-05 缺設定不建帳、不發重設憑證、不宣稱已寄出", async () => {
  for (const key of ["RESEND_API_KEY", "RESEND_FROM_EMAIL", "FRONTEND_URL"]) {
    vi.stubEnv(key, " ");
    for (const call of [register, forgot]) {
      const res = await call();
      expect(res.status).toBe(503);
      expect((await res.text()).includes("已寄")).toBe(false);
    }
    vi.stubEnv(key, key === "RESEND_FROM_EMAIL" ? "sender@example.invalid" : randomUUID());
  }
  expect(stub.member.create.mock.calls.length + stub.member.update.mock.calls.length
    + stub.member.findUnique.mock.calls.length + stub.send.mock.calls.length).toBe(0);
});

it("MEM-06／07 拒收、逾時與結果不明均不自動重寄，帳號有無、查詢錯誤回應一致", async () => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  const absent = await forgot();
  const neutral = await absent.text();
  await httpWork.drain();
  expect(absent.status).toBe(200);
  expect(stub.send.mock.calls.length).toBe(0);
  expect(neutral.includes("已寄")).toBe(false);
  const failure = new Error(email + makeToken());
  for (const result of [
    async () => ({ data: null, error: { statusCode: 422, message: email } }),
    async () => { throw failure; },
    async () => ({ data: null, error: null }),
  ]) {
    stub.send.mockImplementation(result);
    stub.member.findUnique.mockResolvedValue(null);
    const created = await register();
    expect(created.status).toBe(201);
    expect((await created.text()).includes("已寄")).toBe(false);
    await httpWork.drain();
    stub.member.findUnique.mockResolvedValue({ id: "a" });
    const response = await forgot();
    expect(response.status).toBe(absent.status);
    expect(await response.text()).toBe(neutral);
    await httpWork.drain();
    expect(stub.member.update.mock.lastCall?.[0].data.resetTokenExp.getTime()).toBe(now + hour);
    expect(stub.send.mock.calls.length).toBe(2);
    const [first, second] = stub.send.mock.calls.map(([mail]) => mail.html as string);
    expect(/\/member\/verify#token=[a-f0-9]{64}/.test(first) && first.includes("24 小時")).toBe(true);
    expect(/\/member\/reset-password#token=[a-f0-9]{64}/.test(second) && second.includes("1 小時")).toBe(true);
    expect((first + second).includes("?token=")).toBe(false);
    stub.send.mockClear();
  }
  stub.member.findUnique.mockRejectedValueOnce(failure);
  expect(await (await forgot()).text()).toBe(neutral);
  await httpWork.drain();
  expect(logs.length).toBe(7);
  expect(logs.every(args => args.length === 1 && args[0] === "BACKGROUND_WORK_FAILED")).toBe(true);
});

it("MEM-06 寄件尚未落定時即回中性提示，停機仍追蹤原工作", async () => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  stub.send.mockImplementation(async () => { await pending; return { data: null, error: null }; });
  try {
    const response = await register();
    expect((await response.text()).includes("已寄")).toBe(false);
    expect(stub.send.mock.calls.length).toBe(1);
    let drained = false;
    const closing = httpWork.drain().then(() => { drained = true; });
    await new Promise(resolve => setImmediate(resolve));
    expect(drained).toBe(false);
    release();
    await closing;
    expect(stub.send.mock.calls.length).toBe(1);
  } finally {
    release();
  }
});

it("MEM-08 解析與資料庫例外不暴露原始本文、信箱、憑證或例外", async () => {
  const token = makeToken();
  const broken = await post("register", '{"email":"' + email + '","secret":"' + token);
  expect(broken.status).toBe(400);
  expect(await broken.json()).toEqual({ code: "MEMBER_REQUEST_FAILED" });
  stub.member.findMany.mockRejectedValueOnce(Error(email + token));
  const error = await post("verify", { token });
  expect(error.status).toBe(500);
  expect(error.headers.get("cache-control")).toBe("private, no-store");
  expect(await error.json()).toEqual({ code: "MEMBER_REQUEST_FAILED" });
  expect(logs.length === 1 && logs[0].length === 1 && logs[0][0] === "MEMBER_REQUEST_FAILED").toBe(true);
});
