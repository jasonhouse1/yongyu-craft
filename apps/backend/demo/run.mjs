import "./loopback.mjs";
import { fork } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { api, credentials, database, host, inbox, localEnv, pgPort, role, safeError, site, studioEmail } from "./config.mjs";
import { demoClient, lockDemo } from "./database.mjs";
import { cleanupFrontend, newFrontend, prepareFrontend } from "./frontend.mjs";
import { createInbox } from "./inbox.mjs";

function listen(app, port) {
  const server = app.listen(port, host);
  return once(server, "listening").then(() => server);
}

async function close(server) {
  if (!server) return;
  const done = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  server.closeAllConnections();
  await done;
}

const smoke = process.argv[2] === "--smoke";
let stage = "參數";
let db, prisma, mail, outboxProcessor, backend, receiver, child, dir;
let stopRequested = false;
let notifyStop;
const stop = new Promise(resolve => { notifyStop = resolve; });
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => { stopRequested = true; notifyStop(); });
}

try {
  if (process.argv.length !== (smoke ? 3 : 2)) throw Error("USAGE");
  stage = "確認展示庫";
  const secret = credentials();
  for (const name of Object.keys(process.env)) if (name.toUpperCase().startsWith("PG")) delete process.env[name];
  db = demoClient(secret.dbPassword);
  await db.connect();
  await lockDemo(db);
  await db.query("SELECT 1 FROM works LIMIT 1");

  stage = "啟動本機收件器與後端";
  const inboxService = createInbox();
  receiver = await listen(inboxService.app, 3012);
  Object.assign(process.env, localEnv(), {
    DATABASE_URL: `postgresql://${role}:${secret.dbPassword}@${host}:${pgPort}/${database}?sslmode=disable`,
    FRONTEND_URL: site, BACKEND_URL: api, ADMIN_SECRET_KEY: secret.adminKey, JWT_SECRET: secret.jwt,
    RESEND_BASE_URL: inbox, RESEND_API_KEY: "demo-local-only",
    RESEND_FROM_EMAIL: "sender-demo-1218@example.test", INQUIRY_NOTIFY_EMAIL: studioEmail,
    NODE_ENV: "development",
  });
  const { createApplication } = await import("../src/application.ts");
  const { createPollLoop } = await import("../src/shared/outbox/poll-loop.ts");
  const { processInquiryMail } = await import("../src/modules/inquiry/inquiry.subscribers.ts");
  ({ prisma } = await import("../src/shared/db/prisma.ts"));
  ({ outboxProcessor } = await import("../src/shared/outbox/outbox-processor.ts"));
  const { app, httpWork } = createApplication({ frontendUrl: site, isDev: true, isStopping: () => stopRequested });
  backend = await listen(app, 3000);
  mail = createPollLoop(shouldStop => processInquiryMail(shouldStop, { deliveryMs: 2000, ackAndMarginMs: 1000 }));
  mail.start();
  outboxProcessor.start();

  stage = "啟動隔離前端";
  dir = newFrontend();
  prepareFrontend(dir);
  child = fork(fileURLToPath(new URL("./next.mjs", import.meta.url)), [], {
    cwd: dir, env: { ...localEnv(dir), NEXT_PUBLIC_API_URL: api, NODE_ENV: "development" },
    windowsHide: true, stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  // Next 的啟動診斷只顯示已知安全的編譯階段，避免輸出請求、cookie 與完整例外。
  child.stdout.on("data", chunk => {
    for (const line of String(chunk).split("\n")) if (/^\s*[○✓].*Compil/.test(line)) console.log(line.trim());
  });
  child.stderr.resume();
  const exit = once(child, "exit").then(() => { if (!stopRequested) throw Error("FRONTEND_EXIT"); });
  await Promise.race([once(child, "message"), exit, stop]);
  if (!stopRequested) {
    const health = await fetch(api + "/health", { signal: AbortSignal.timeout(5000) });
    if (!health.ok) throw Error("BACKEND_HEALTH_FAILED");
    console.log("本機展示服務已就緒", site, api, inbox);
    if (smoke) {
      stage = "驗收";
      const { verify } = await import("./verify.mjs");
      await verify(secret, inboxService.messages, dir);
    } else {
      await Promise.race([exit, stop]);
    }
  }
  stopRequested = true;
  mail.stopScheduling();
  outboxProcessor.stop();
  await Promise.all([close(backend), httpWork.drain(), mail.drain()]);
  backend = undefined;
} catch (error) {
  console.error(stage + "失敗（" + safeError(error) + "）");
  process.exitCode = 1;
} finally {
  stopRequested = true;
  try {
    mail?.stopScheduling();
    outboxProcessor?.stop();
    await Promise.all([close(backend), mail?.drain()]);
    await prisma?.$disconnect();
    await close(receiver);
    if (child && child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, "exit");
      if (child.connected) child.disconnect();
      else child.kill();
      await stopped;
    }
    if (dir) cleanupFrontend(dir);
    console.log("展示服務已停止，展示庫保留");
  } catch (error) {
    console.error("停止或清理失敗（" + safeError(error) + "）");
    process.exitCode = 1;
  } finally {
    await db?.end().catch(() => {});
  }
}
