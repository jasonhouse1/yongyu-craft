import { prisma } from "../../shared/db/prisma";
import { emailService, MailRejected } from "../../shared/email/email.service";
import { attempts, customer, queued, sending, studio } from "./inquiry.events";

type MailEvent = { eventId: string; aggregateId: string; eventType: string; retryCount: number };
const scope = { aggregateType: "inquiry", eventType: { in: [studio, customer] } };

async function dispatch(event: MailEvent) {
  const { eventId, aggregateId, eventType, retryCount } = event;
  // 每封信在呼叫外部服務前先獨佔。舊輪詢的快照不得領走已重試或已完成的事件。
  const claim = await prisma.outboxEvent.updateMany({
    where: { eventId, status: queued, retryCount },
    data: { status: sending, lastRetryAt: new Date() },
  });
  if (claim.count !== 1) return;

  const where = { eventId, status: sending };
  const inquiry = await prisma.inquiry.findUnique({ where: { id: aggregateId } });
  if (!inquiry) {
    await prisma.outboxEvent.updateMany({ where, data: { status: "failed", errorMessage: "MISSING_INQUIRY" } });
    return;
  }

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

export async function processInquiryMail() {
  // 包含寄送中斷線、程序重啟、成功後回寫失敗。不能由時間推定未寄出。
  await prisma.outboxEvent.updateMany({
    where: { ...scope, status: sending, lastRetryAt: { lt: new Date(Date.now() - 5 * 60_000) } },
    data: { status: "unknown", errorMessage: "STALE_CLAIM" },
  });
  const batch = await prisma.outboxEvent.findMany({
    where: { ...scope, status: queued, retryCount: { lt: attempts } },
    select: { eventId: true, aggregateId: true, eventType: true, retryCount: true },
    orderBy: [{ createdAt: "asc" }, { eventId: "asc" }], take: 10,
  });
  for (const event of batch) {
    await dispatch(event).catch(() => console.error("[Inquiry] notification state unconfirmed"));
  }
}
