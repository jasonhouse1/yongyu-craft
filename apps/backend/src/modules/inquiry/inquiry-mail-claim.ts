import type { Prisma } from "../../../generated/prisma/client";
import { prisma } from "../../shared/db/prisma";
import { attempts, classifyMailGroup, customer, legacy, queued, sending, studio } from "./inquiry.events";
import type { MailCandidate } from "./inquiry.events";

export type Claim = MailCandidate & { claimedAt: Date };

function identity(event: MailCandidate) {
  const { eventId, aggregateId, eventType, retryCount } = event;
  return { eventId, aggregateId, eventType, retryCount, aggregateType: "inquiry" };
}

export function claimWhere(claim: Claim) {
  return { ...identity(claim), status: sending, lastRetryAt: claim.claimedAt };
}

async function inspect(tx: Prisma.TransactionClient, aggregateId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"inquiry:" + aggregateId}, 0))`;
  const events = await tx.outboxEvent.findMany({
    where: { aggregateId, aggregateType: "inquiry", eventType: { in: [studio, customer, legacy] } },
    select: { eventId: true, aggregateId: true, eventType: true, status: true, retryCount: true, errorMessage: true },
    orderBy: { eventId: "asc" },
  });
  const group = classifyMailGroup(events);
  for (const event of events) {
    if (event.eventType === legacy || event.status !== queued || event.retryCount < 0 || event.retryCount >= attempts) continue;
    const reason = group.reason(event.eventType);
    if (!reason) continue;
    const result = await tx.outboxEvent.updateMany({
      where: { ...identity(event), status: queued, errorMessage: event.errorMessage },
      data: { status: "unknown", errorMessage: event.errorMessage ?? reason },
    });
    if (result.count > 1) throw Error("MAIL_GROUP_UNCONFIRMED");
    if (result.count === 1 && event.errorMessage !== null) console.error(reason);
  }
  return group;
}

const transactionOptions = { isolationLevel: "ReadCommitted" } as const;

export function claimIfUnique(event: MailCandidate, shouldStop: () => boolean) {
  return prisma.$transaction(async tx => {
    const group = await inspect(tx, event.aggregateId);
    if (shouldStop() || group.reason(event.eventType) || group.legacyEvents.length) return;
    const claimedAt = new Date();
    const row = await tx.outboxEvent.updateMany({
      where: { ...identity(event), status: queued },
      data: { status: sending, lastRetryAt: claimedAt },
    });
    if (row.count > 1) throw Error("MAIL_GROUP_UNCONFIRMED");
    if (row.count === 1) return { ...event, claimedAt };
  }, transactionOptions);
}

export function authorizeDelivery(claim: Claim) {
  return prisma.$transaction(async tx => {
    const group = await inspect(tx, claim.aggregateId);
    const reason = group.reason(claim.eventType);
    if (reason) {
      await tx.outboxEvent.updateMany({
        where: claimWhere(claim), data: { status: "unknown", errorMessage: reason },
      });
      return false;
    }
    if (group.legacyEvents.length) return false;
    return (await tx.outboxEvent.findMany({ where: claimWhere(claim), select: { eventId: true } })).length === 1;
  }, transactionOptions);
}
