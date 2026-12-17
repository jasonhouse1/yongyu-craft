import { prisma } from "../../shared/db/prisma";
import { emailService, MailRejected } from "../../shared/email/email.service";
import { attempts, customer, queued, sending, studio } from "./inquiry.events";

import { authorizeDelivery, claimIfUnique, claimWhere } from "./inquiry-mail-claim";
import type { MailCandidate } from "./inquiry.events";

const scope = { aggregateType: "inquiry", eventType: { in: [studio, customer] } };

async function dispatch(event: MailCandidate, shouldStop: () => boolean) {
  const claim = await claimIfUnique(event, shouldStop).catch(() => console.error("MAIL_GROUP_UNCONFIRMED"));
  if (!claim) return;
  const { aggregateId, eventType, retryCount } = claim;
  const where = claimWhere(claim);
  async function stopBeforeSend() {
    if (!shouldStop()) return false;
    await prisma.outboxEvent.updateMany({
      where, data: { status: "unknown", errorMessage: "STOP_BEFORE_SEND" },
    });
    return true;
  }
  if (shouldStop()) return stopBeforeSend();
  const inquiry = await prisma.inquiry.findUnique({ where: { id: aggregateId } });
  if (shouldStop()) return stopBeforeSend();
  if (!inquiry) {
    await prisma.outboxEvent.updateMany({ where, data: { status: "failed", errorMessage: "MISSING_INQUIRY" } });
    return;
  }

  const authorized = await authorizeDelivery(claim).catch(() => console.error("MAIL_GROUP_UNCONFIRMED"));
  if (!authorized) return;
  if (shouldStop()) return stopBeforeSend();

  const { id: inquiryId, name, email, message, phone, workId, inquiryType, budgetRange } = inquiry;
  try {
    if (eventType === studio) {
      await emailService.sendInquiryNotification({
        inquiryId, name, email, message, phone: phone ?? undefined, workId: workId ?? undefined,
        inquiryType, budgetRange: budgetRange ?? undefined,
      });
    } else {
      await emailService.sendInquiryConfirmation({ inquiryId, name, email });
    }
  } catch (err) {
    const rejected = err instanceof MailRejected;
    await prisma.outboxEvent.updateMany({
      where,
      data: {
        status: !rejected ? "unknown" : retryCount + 1 >= attempts ? "failed" : queued,
        retryCount: { increment: 1 },
        errorMessage: rejected ? err.message : "UNCONFIRMED",
      },
    });
    return;
  }
  // 服務商已接受但結果寫入失敗時，維持 sending，交由逾時對帳。絕不回到佇列。
  await prisma.outboxEvent.updateMany({
    where, data: { status: "processed", processedAt: new Date(), errorMessage: null },
  });
}

export async function processInquiryMail(shouldStop = () => false) {
  if (shouldStop()) return;
  // 包含寄送中斷線、程序重啟、成功後回寫失敗。不能由時間推定未寄出。
  await prisma.outboxEvent.updateMany({
    where: { ...scope, status: sending, lastRetryAt: { lt: new Date(Date.now() - 5 * 60_000) } },
    data: { status: "unknown", errorMessage: "STALE_CLAIM" },
  });
  if (shouldStop()) return;
  const batch = await prisma.outboxEvent.findMany({
    where: { ...scope, status: queued, retryCount: { gte: 0, lt: attempts } },
    select: { eventId: true, aggregateId: true, eventType: true, retryCount: true },
    orderBy: [{ createdAt: "asc" }, { eventId: "asc" }], take: 10,
  });
  for (const event of batch) {
    if (shouldStop()) break;
    await dispatch(event, shouldStop).catch(() => console.error("[Inquiry] notification state unconfirmed"));
  }
}
