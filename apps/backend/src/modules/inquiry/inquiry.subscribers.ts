import { prisma } from "../../shared/db/prisma";
import {
  awaitInquiryDelivery, drainInquiryTransport, emailService, MailRejected,
} from "../../shared/email/email.service";
import { attempts, queued, studio } from "./inquiry.events";
import type { MailCandidate } from "./inquiry.events";
import { authorizeDelivery, claimIfUnique, expireClaims, finishClaim, mailScope } from "./inquiry-mail-claim";

export type DeliveryBudget = { deliveryMs: number; ackAndMarginMs: number };

async function dispatch(event: MailCandidate, shouldStop: () => boolean, budget?: DeliveryBudget) {
  const claim = await claimIfUnique(event, shouldStop).catch(() => console.error("MAIL_GROUP_UNCONFIRMED"));
  if (!claim) return;
  const { aggregateId, eventType, retryCount } = claim;
  const handoff = (errorMessage: string) => finishClaim(claim, { status: "unknown", errorMessage }, true);
  if (shouldStop()) return handoff("STOP_BEFORE_SEND");
  const inquiry = await prisma.inquiry.findUnique({ where: { id: aggregateId } });
  if (shouldStop()) return handoff("STOP_BEFORE_SEND");
  if (!inquiry) return finishClaim(claim, { status: "failed", errorMessage: "MISSING_INQUIRY" });

  const checkStarted = performance.now();
  const remaining = await authorizeDelivery(claim).catch(() => console.error("MAIL_GROUP_UNCONFIRMED"));
  if (remaining === undefined) return;
  const { id: inquiryId, name, email, message, phone, workId, inquiryType, budgetRange } = inquiry;
  const send = eventType === studio
    ? () => emailService.sendInquiryNotification({
        inquiryId, name, email, message, phone: phone ?? undefined, workId: workId ?? undefined,
        inquiryType, budgetRange: budgetRange ?? undefined,
      })
    : () => emailService.sendInquiryConfirmation({ inquiryId, name, email });
  const available = Math.floor(remaining - (performance.now() - checkStarted));
  if (shouldStop()) return handoff("STOP_BEFORE_SEND");
  if (available <= 0 || (budget && available < budget.deliveryMs + budget.ackAndMarginMs)) {
    return handoff("LEASE_TOO_SHORT");
  }

  try {
    await awaitInquiryDelivery(send, budget?.deliveryMs ?? available);
  } catch (err) {
    const rejected = err instanceof MailRejected;
    await finishClaim(claim, {
      status: !rejected ? "unknown" : retryCount + 1 >= attempts ? "failed" : queued,
      retryCount: { increment: 1 },
      errorMessage: rejected ? err.message : "UNCONFIRMED",
    });
    return;
  }
  await finishClaim(claim, { status: "processed", processedAt: new Date(), errorMessage: null });
}

let active: Promise<void> | undefined;

async function runBatch(shouldStop: () => boolean, budget?: DeliveryBudget) {
  if (shouldStop()) return;
  await expireClaims();
  if (shouldStop()) return;
  const batch = await prisma.outboxEvent.findMany({
    where: { ...mailScope, status: queued, retryCount: { gte: 0, lt: attempts } },
    select: { eventId: true, aggregateId: true, eventType: true, retryCount: true },
    orderBy: [{ createdAt: "asc" }, { eventId: "asc" }], take: 10,
  });
  for (const event of batch) {
    if (shouldStop()) break;
    await dispatch(event, shouldStop, budget).catch(() => console.error("MAIL_GROUP_UNCONFIRMED"));
    // 等待底層呼叫落定才釋放投遞槽。逾時後到達的結果不再回寫。
    await drainInquiryTransport();
  }
}

export function processInquiryMail(shouldStop = () => false, budget?: DeliveryBudget) {
  if (!active) active = runBatch(shouldStop, budget).finally(() => { active = undefined; });
  return active;
}
