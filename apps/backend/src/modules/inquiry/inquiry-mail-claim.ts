import type { Prisma } from "../../../generated/prisma/client";
import { prisma } from "../../shared/db/prisma";
import { attempts, classifyMailGroup, customer, leaseMs, legacy, queued, sending, studio } from "./inquiry.events";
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

async function databaseTime(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<{ now: Date }[]>`
    SELECT date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC') AS now`;
  return row.now;
}

async function lockClaim(tx: Prisma.TransactionClient, claim: Claim) {
  const rows = await tx.$queryRaw<{ eventId: string }[]>`
    SELECT "eventId" FROM "outbox_events"
    WHERE "eventId" = ${claim.eventId} AND "aggregateId" = ${claim.aggregateId}
      AND "eventType" = ${claim.eventType} AND "retryCount" = ${claim.retryCount}
      AND "aggregateType" = 'inquiry' AND "status" = ${sending} AND "lastRetryAt" = ${claim.claimedAt}
    FOR UPDATE`;
  if (rows.length > 1) throw Error("CLAIM_COUNT_INVALID");
  return rows.length === 1;
}

export function claimIfUnique(event: MailCandidate, shouldStop: () => boolean) {
  return prisma.$transaction(async tx => {
    const group = await inspect(tx, event.aggregateId);
    if (shouldStop() || group.reason(event.eventType) || group.legacyEvents.length) return;
    const claimedAt = await databaseTime(tx);
    if (shouldStop()) return;
    const row = await tx.outboxEvent.updateManyAndReturn({
      where: { ...identity(event), status: queued },
      data: { status: sending, lastRetryAt: claimedAt },
      select: { lastRetryAt: true },
    });
    if (row.length > 1 || (row.length === 1 && !row[0].lastRetryAt)) throw Error("MAIL_GROUP_UNCONFIRMED");
    if (row[0]?.lastRetryAt) return { ...event, claimedAt: row[0].lastRetryAt };
  }, transactionOptions);
}

export function authorizeDelivery(claim: Claim) {
  return prisma.$transaction(async tx => {
    const group = await inspect(tx, claim.aggregateId);
    const reason = group.reason(claim.eventType) ?? (group.legacyEvents.length ? "LEGACY_MIXED" : undefined);
    if (reason) {
      const result = await tx.outboxEvent.updateMany({
        where: claimWhere(claim), data: { status: "unknown", errorMessage: reason },
      });
      if (result.count > 1) throw Error("MAIL_GROUP_UNCONFIRMED");
      if (result.count === 0) console.error("CLAIM_LOST");
      return;
    }
    if (!await lockClaim(tx, claim)) {
      console.error("CLAIM_LOST");
      return;
    }
    return +claim.claimedAt + leaseMs - +(await databaseTime(tx));
  }, transactionOptions);
}

export async function finishClaim(
  claim: Claim, data: Prisma.OutboxEventUpdateManyMutationInput, uncalled = false,
) {
  try {
    const count = await prisma.$transaction(async tx => {
      if (!await lockClaim(tx, claim)) return 0;
      const now = await databaseTime(tx);
      const expired = +now >= +claim.claimedAt + leaseMs;
      const update = expired && !uncalled ? { status: "unknown", errorMessage: "STALE_CLAIM" } : data;
      const changed = await tx.outboxEvent.updateMany({ where: claimWhere(claim), data: update });
      if (changed.count > 1) throw Error("ACK_UNCONFIRMED");
      return changed.count;
    }, transactionOptions);
    if (count === 0) console.error("CLAIM_LOST");
  } catch {
    console.error("ACK_UNCONFIRMED");
  }
}

export const mailScope = { aggregateType: "inquiry", eventType: { in: [studio, customer] } };

export async function expireClaims() {
  await prisma.$transaction(async tx => {
    const now = await databaseTime(tx);
    const where = { ...mailScope, status: sending };
    await tx.outboxEvent.updateMany({
      where: { ...where, lastRetryAt: null },
      data: { status: "unknown", errorMessage: "INVALID_CLAIM" },
    });
    await tx.outboxEvent.updateMany({
      where: { ...where, lastRetryAt: { lte: new Date(+now - leaseMs) } },
      data: { status: "unknown", errorMessage: "STALE_CLAIM" },
    });
  }, transactionOptions);
}
