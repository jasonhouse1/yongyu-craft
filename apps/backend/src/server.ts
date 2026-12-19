import { execution } from "./bootstrap-policy";
import { createApplication } from "./application";
import { outboxProcessor } from "./shared/outbox/outbox-processor";
import { createPollLoop } from "./shared/outbox/poll-loop";
import { processInquiryMail } from "./modules/inquiry/inquiry.subscribers";
import { createShutdown } from "./shared/shutdown";
import { prisma } from "./shared/db/prisma";

const { isDev, policy, budget } = execution;
let stopping = false;
const { app, httpWork } = createApplication({
  frontendUrl: process.env.FRONTEND_URL,
  isDev, policy,
  isStopping: () => stopping,
});
const mail = createPollLoop(shouldStop => processInquiryMail(shouldStop, budget));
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

const shutdown = budget
  ? createShutdown({
      graceMs: budget.graceMs, closeBudgetMs: budget.closeBudgetMs,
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
