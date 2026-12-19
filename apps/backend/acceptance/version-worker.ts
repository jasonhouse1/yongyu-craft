import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";

async function main() {
  if (process.env.YY_APPROVED_LOCAL_PG !== "AP-R10-disposable-only" || !process.send) throw Error();
  for (const key of Object.keys(process.env)) if (key.startsWith("PG")) delete process.env[key];
  const input = once(process, "message", { signal: AbortSignal.timeout(15000) });
  process.send("init");
  const [{ password, name, skew }] = await input;
  if (!password || !["rh_fast", "rh_slow", "rh_fixed"].includes(name)) throw Error();
  const session = randomUUID();
  process.env.ADMIN_SECRET_KEY = session;
  const db = new PrismaClient({ adapter: new PrismaPg({
    user: "yy_r5_test", database: "yongyu_r5_acceptance", host: "127.0.0.1", port: 54329, password,
    application_name: name, ssl: false, max: 1, connectionTimeoutMillis: 3000,
    options: name === "rh_slow" ? "-c timezone=Asia/Taipei" : "-c timezone=UTC",
  }) });
  // 只替換連線來源，實際 HTTP、驗權、Prisma 查詢及 PostgreSQL 鎖全部保留。
  Object.assign(globalThis, { prisma: db });
  const realNow = Date.now.bind(Date);
  Date.now = () => name === "rh_fixed" ? skew : realNow() + skew;
  const app = express();
  app.use(express.json());
  const { adminInquiriesRouter } = await import("../src/modules/admin/admin-inquiries.controller");
  app.use("/admin", adminInquiriesRouter);
  const failed: express.ErrorRequestHandler = (_error, _req, res, _next) => { res.sendStatus(500); };
  app.use(failed);
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error();
    const [guard] = await db.$queryRaw<{ ok: boolean }[]>`
      SELECT current_database() = 'yongyu_r5_acceptance' AND current_user = 'yy_r5_test'
        AND inet_server_addr() = '127.0.0.1'::inet AND inet_server_port() = 54329 AS ok`;
    if (!guard?.ok) throw Error();
    let result: unknown = "ready";
    while (process.connected) {
      const command = once(process, "message", { signal: AbortSignal.timeout(60000) });
      process.send(result);
      const [message] = await command;
      if (message === "stop") break;
      const { id, body } = message;
      const response = await fetch("http://127.0.0.1:" + address.port + "/admin/" + encodeURIComponent(id)
        + (body ? "/status" : ""), {
        method: body ? "PUT" : "GET", headers: { "x-admin-key": session, "content-type": "application/json" },
        body: body && JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(20000),
      });
      const data = await response.json() as { updatedAt?: string; status?: string; adminNote?: string };
      result = { http: response.status, version: data.updatedAt, status: data.status, note: data.adminNote, now: Date.now() };
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db.$disconnect();
  }
}

main().catch(() => {
  process.send?.("worker-error");
  process.exitCode = 1;
}).finally(() => process.disconnect?.());
