import "dotenv/config";
import { createApplication } from "./application";
import { outboxProcessor } from "./shared/outbox/outbox-processor";
import { createPollLoop } from "./shared/outbox/poll-loop";
import { processInquiryMail } from "./modules/inquiry/inquiry.subscribers";
import { createShutdown } from "./shared/shutdown";
import { prisma } from "./shared/db/prisma";

let stopping = false;
const { app, httpWork } = createApplication({
  frontendUrl: process.env.FRONTEND_URL,
  isDev: process.env.NODE_ENV !== "production",
  isStopping: () => stopping,
});
const mail = createPollLoop(processInquiryMail);
const port = process.env.PORT ?? 3000;
const server = app.listen(port, () => {
  if (stopping) return;
  console.log(`Backend running at http://localhost:${port}`);
  mail.start();
  outboxProcessor.start();
});

function stopScheduling() {
  mail.stopScheduling();
  outboxProcessor.stop();
}

function closeHttp() {
  const closed = new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  });
  server.closeIdleConnections();
  return closed;
}

async function drain() {
  await Promise.all([httpWork.drain(), mail.drain(), outboxProcessor.drain()]);
}

const grace = process.env.SHUTDOWN_GRACE_MS;
const closeBudget = process.env.SHUTDOWN_CLOSE_BUDGET_MS;
const shutdown = grace !== undefined || closeBudget !== undefined
  ? createShutdown({
      graceMs: Number(grace), closeBudgetMs: Number(closeBudget),
      markUnready() { stopping = true; },
      stopScheduling, closeHttp, drain, disconnect: () => prisma.$disconnect(),
      forceClose: () => server.closeAllConnections(),
      exit: code => process.exit(code),
    })
  : async () => {
      if (stopping) return;
      stopping = true;
      stopScheduling();
      try {
        await Promise.all([closeHttp(), drain()]);
        await prisma.$disconnect();
      } catch {
        console.error("SHUTDOWN_INCOMPLETE");
        process.exitCode = 1;
      }
    };

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
