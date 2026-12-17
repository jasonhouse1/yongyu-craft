import "dotenv/config";
import { createApplication } from "./application";
import { outboxProcessor } from "./shared/outbox/outbox-processor";
import { createPollLoop } from "./shared/outbox/poll-loop";
import { leaseMs } from "./modules/inquiry/inquiry.events";
import { processInquiryMail } from "./modules/inquiry/inquiry.subscribers";
import { createShutdown } from "./shared/shutdown";
import { prisma } from "./shared/db/prisma";

let stopping = false;
const { app, httpWork } = createApplication({
  frontendUrl: process.env.FRONTEND_URL,
  isDev: process.env.NODE_ENV !== "production",
  isStopping: () => stopping,
});
const grace = process.env.SHUTDOWN_GRACE_MS;
const closeBudget = process.env.SHUTDOWN_CLOSE_BUDGET_MS;
const deliveryMs = process.env.INQUIRY_DELIVERY_MS;
const ackAndMarginMs = process.env.INQUIRY_ACK_AND_MARGIN_MS;
const usesBudget = [grace, closeBudget, deliveryMs, ackAndMarginMs].some(value => value !== undefined);
const budget = usesBudget ? { deliveryMs: Number(deliveryMs), ackAndMarginMs: Number(ackAndMarginMs) } : undefined;
if (usesBudget && (
  ![grace, closeBudget, deliveryMs, ackAndMarginMs].map(Number).every(value => Number.isSafeInteger(value) && value > 0)
  || Number(grace) > 2_147_483_647
  || Number(deliveryMs) + Number(ackAndMarginMs) + Number(closeBudget) >= Number(grace)
  || Number(deliveryMs) + Number(ackAndMarginMs) >= leaseMs
)) throw Error("SHUTDOWN_POLICY_INVALID");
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

const shutdown = usesBudget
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
