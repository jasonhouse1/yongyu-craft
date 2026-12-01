import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
import jwt from "jsonwebtoken";

const mocks = vi.hoisted(() => {
  // PR #15 validates JWT configuration while importing the member router.
  // Set only our fictional fixture before imports, independent of host secrets.
  const signingKey = "sec002-fictional-jwt-not-production";
  vi.stubEnv("JWT_SECRET", signingKey);
  return {
    signingKey,
    create: vi.fn(), findById: vi.fn(), publish: vi.fn(), notify: vi.fn(), confirm: vi.fn(),
    findMany: vi.fn(), count: vi.fn(), findUnique: vi.fn(), update: vi.fn(),
  };
});
vi.mock("../src/modules/inquiry/inquiry.repository", () => ({
  InquiryRepository: class { create = mocks.create; findById = mocks.findById; },
}));
vi.mock("../src/shared/db/prisma", () => ({ prisma: { inquiry: {
  findMany: mocks.findMany, count: mocks.count, findUnique: mocks.findUnique, update: mocks.update,
} } }));
vi.mock("../src/shared/outbox/outbox-processor", () => ({ outboxProcessor: { publish: mocks.publish } }));
vi.mock("../src/shared/email/email.service", () => ({ emailService: {
  sendInquiryNotification: mocks.notify, sendInquiryConfirmation: mocks.confirm,
} }));

import { inquiryRouter } from "../src/modules/inquiry/inquiry.controller";
import { adminInquiriesRouter } from "../src/modules/admin/admin-inquiries.controller";
import { memberProfileRouter } from "../src/modules/member/member-profile.controller";

// Everything in this suite is fictional; no DB module, server.ts, dotenv or mail client runs.
const owner = "owner@sec002.invalid";
const other = "other@sec002.invalid";
const adminKey = "sec002-fictional-admin-not-production";
const signingKey = mocks.signingKey;
const createdAt = new Date("2026-12-01T00:00:00Z");
const existingId = "00000000-0000-4000-8000-000000000034";
const absentId = "00000000-0000-4000-8000-000000000099";
const record = { id: existingId, name: "虛構測試顧客", email: owner, phone: "fictional-phone",
  message: "fictional-private-message", adminNote: "fictional-admin-note", inquiryType: "artwork",
  status: "newInquiry", createdAt, workId: null, budgetRange: null };
const missing = { code: "INQUIRY_NOT_FOUND", message: "Inquiry not found" };
const queryMethods = () => [mocks.findById, mocks.findMany, mocks.count, mocks.findUnique, mocks.update];
let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.set("env", "production");
  app.use(express.json());
  app.use("/api/inquiries", inquiryRouter);
  app.use("/api/admin/inquiries", adminInquiriesRouter);
  app.use("/api/member", memberProfileRouter);
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
    server.once("error", reject);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing local HTTP address");
  base = `http://127.0.0.1:${address.port}`;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ADMIN_SECRET_KEY", adminKey);
  vi.stubEnv("JWT_SECRET", signingKey);
  mocks.create.mockImplementation(async input => ({ ...record, ...input }));
  mocks.findById.mockImplementation(async id => id === existingId ? record : null);
  mocks.publish.mockResolvedValue(undefined);
  mocks.notify.mockResolvedValue(undefined);
  mocks.confirm.mockResolvedValue(undefined);
});

const credentials: [string, () => Record<string, string>][] = [
  ["anonymous", () => ({})],
  ["wrong admin header", () => ({ "x-admin-key": "wrong" })],
  ["cookie alone", () => ({ cookie: "admin_key=untrusted" })],
  ["unsigned bearer", () => ({ authorization: "Bearer unsigned.invalid.token" })],
  ["foreign signed bearer", () => ({ authorization: `Bearer ${jwt.sign({ email: other }, "other-fictional-key")}` })],
  ["legitimate owner bearer", () => ({ authorization: `Bearer ${jwt.sign({ memberId: "fixture-owner", email: owner }, signingKey)}` })],
  ["legitimate other bearer", () => ({ authorization: `Bearer ${jwt.sign({ memberId: "fixture-other", email: other }, signingKey)}` })],
  ["legitimate admin header", () => ({ "x-admin-key": adminKey })],
];

describe.each(credentials)("public reader with %s", (_label, headers) => {
  it.each([existingId, absentId])("always refuses a fictional record without any query (%s)", async id => {
    const response = await fetch(`${base}/api/inquiries/${id}?email=${encodeURIComponent(owner)}`, { headers: headers() });
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(missing);
    for (const query of queryMethods()) expect(query).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

it.each(["ADMIN_SECRET_KEY", "JWT_SECRET"])("public refusal is independent of missing %s", async setting => {
  vi.stubEnv(setting, "");
  for (const id of [existingId, absentId]) {
    const response = await fetch(`${base}/api/inquiries/${id}`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual(missing);
  }
  for (const query of queryMethods()) expect(query).not.toHaveBeenCalled();
});

it("public collection and implicit HEAD reveal neither data nor existence", async () => {
  for (const suffix of ["", `/${existingId}`, `/${absentId}`]) {
    const response = await fetch(`${base}/api/inquiries${suffix}`, { method: "HEAD" });
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("");
  }
  const response = await fetch(`${base}/api/inquiries`);
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual(missing);
  for (const query of queryMethods()) expect(query).not.toHaveBeenCalled();
});

it("public refusal and validation do not log request contents or credentials", async () => {
  const spies = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
  try {
    await fetch(`${base}/api/inquiries/${existingId}`, { headers: { cookie: "admin_key=fictional-private-value" } });
    await fetch(`${base}/api/inquiries`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: owner, message: "fictional-private-message" }),
    });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  } finally { for (const spy of spies) spy.mockRestore(); }
});

it("public POST retains the minimal success DTO and the real service event contract", async () => {
  const response = await fetch(`${base}/api/inquiries`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: record.name, email: owner, message: record.message, products: [{ id: "fixture", name: "test" }] }),
  });
  expect(response.status).toBe(201);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ inquiryId: existingId, createdAt: createdAt.toISOString() });
  expect(mocks.create).toHaveBeenCalledWith({ name: record.name, email: owner, message: record.message, inquiryType: "artwork" });
  expect(mocks.publish).toHaveBeenCalledOnce();
  expect(mocks.publish).toHaveBeenCalledWith(expect.objectContaining({ eventType: "INQUIRY_SUBMITTED", aggregateId: existingId }));
  // PR #16 moves inline mail into outbox subscribers; do not bind this API test to delivery mechanics.
  expect(mocks.findById).not.toHaveBeenCalled();
});

it.each([
  { name: "", email: owner, message: "test" },
  { name: "test", email: "invalid", message: "test" },
  { name: "test", email: owner, message: "" },
  { name: "test", email: owner, message: "test", honeypot: "filled" },
])("public POST retains validation failures and does not create or send", async input => {
  const response = await fetch(`${base}/api/inquiries`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  expect(response.status).toBe(400);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body = await response.json();
  expect(body.code).toBe("VALIDATION_ERROR");
  expect(body.message).toBe("Invalid inquiry payload");
  expect(body.details).toBeDefined();
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(mocks.notify).not.toHaveBeenCalled();
  expect(mocks.confirm).not.toHaveBeenCalled();
});

const deniedAdminCredentials: Record<string, string>[] = [{}, { "x-admin-key": "wrong" }];
it.each(deniedAdminCredentials)("existing admin reader refuses missing/wrong credentials without a query", async headers => {
  const response = await fetch(`${base}/api/admin/inquiries`, { headers });
  expect(response.status).toBe(401);
  for (const query of queryMethods()) expect(query).not.toHaveBeenCalled();
});
it("existing admin reader fails closed without configuration", async () => {
  vi.stubEnv("ADMIN_SECRET_KEY", "");
  expect((await fetch(`${base}/api/admin/inquiries`, { headers: { "x-admin-key": adminKey } })).status).toBe(503);
  for (const query of queryMethods()) expect(query).not.toHaveBeenCalled();
});
it("existing authorized admin reader still returns its intended data", async () => {
  mocks.findMany.mockResolvedValue([record]); mocks.count.mockResolvedValue(1);
  const response = await fetch(`${base}/api/admin/inquiries`, { headers: { "x-admin-key": adminKey } });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ items: [{ ...record, createdAt: createdAt.toISOString() }], total: 1, page: 1, limit: 20 });
});

it.each([undefined, "Bearer invalid", `Bearer ${jwt.sign({ email: other }, "foreign-fictional-key")}`])("existing member reader refuses missing/invalid bearer", async authorization => {
  const response = await fetch(`${base}/api/member/inquiries`, { headers: authorization ? { authorization } : {} });
  expect(response.status).toBe(401);
  for (const query of queryMethods()) expect(query).not.toHaveBeenCalled();
});
it("existing legitimate member reader keeps its filter and minimal select, ignoring supplied other email", async () => {
  mocks.findMany.mockImplementation(async options => {
    expect(options.where).toEqual({ email: owner });
    expect(options.select).toEqual({ id: true, inquiryType: true, status: true, message: true, createdAt: true });
    return [{ id: existingId, inquiryType: "artwork", status: "newInquiry", message: record.message, createdAt }];
  });
  const authorization = `Bearer ${jwt.sign({ memberId: "fixture-owner", email: owner }, signingKey)}`;
  const response = await fetch(`${base}/api/member/inquiries?email=${encodeURIComponent(other)}`, { headers: { authorization } });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.items).toHaveLength(1);
  expect(Object.keys(body.items[0]).sort()).toEqual(["createdAt", "id", "inquiryType", "message", "status"]);
  expect(mocks.findMany).toHaveBeenCalledOnce();
});
