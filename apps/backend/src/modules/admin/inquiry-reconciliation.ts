import type { Prisma, InquiryStatus } from "../../../generated/prisma/client";
import { attempts, classifyMailGroup, customer, leaseMs, legacy, queued, sending, studio } from "../inquiry/inquiry.events";

type Reader = Pick<Prisma.TransactionClient, "outboxEvent">;
type Event = {
  aggregateId: string;
  eventType: string;
  status: string;
  retryCount: number;
  createdAt: Date;
  lastRetryAt: Date | null;
};

function channel(events: Event[], now: number) {
  if (!events.length) return "missing";
  if (events.length !== 1) return "duplicate";
  const [event] = events;
  if (event.status === "processed") return "accepted";
  if (event.status === "failed") return "failed";
  if (event.status === sending && event.lastRetryAt && now - +event.lastRetryAt < leaseMs) return "sending";
  if (event.status === queued) {
    if (event.retryCount < 0 || event.retryCount >= attempts) return "failed";
    if (now - +event.createdAt >= 600_000) return "delayed";
    return event.retryCount ? "retrying" : "queued";
  }
  return "unknown";
}

export function reconcile(events: Event[], now: number) {
  const { studioEvents, customerEvents, legacyEvents: old, reason } = classifyMailGroup(events);
  if (old.length) {
    // 舊事件只有一個合併結果，不能推定其中任一封的收件情形。
    const combined = reason(studio) ? "duplicate" : old[0].status === "processed" ? "legacy" : "legacyReview";
    return { studio: combined, customer: combined, review: combined !== "legacy" };
  }
  const result = {
    studio: channel(studioEvents, now),
    customer: channel(customerEvents, now),
  };
  return { ...result, review: Object.values(result).some(s => !["queued", "sending", "accepted"].includes(s)) };
}

export async function withNotifications<T extends { id: string }>(db: Reader, rows: T[], now = Date.now()) {
  if (!rows.length) return [];
  const events = await db.outboxEvent.findMany({
    where: {
      aggregateType: "inquiry", aggregateId: { in: rows.map(row => row.id) },
      eventType: { in: [studio, customer, legacy] },
    },
    select: { aggregateId: true, eventType: true, status: true, retryCount: true, createdAt: true, lastRetryAt: true },
  });
  const groups = new Map<string, Event[]>();
  for (const event of events) {
    const group = groups.get(event.aggregateId) ?? [];
    group.push(event);
    groups.set(event.aggregateId, group);
  }
  return rows.map(row => ({ ...row, notifications: reconcile(groups.get(row.id) ?? [], now) }));
}

export const orderBy = [{ createdAt: "desc" }, { id: "desc" }] satisfies Prisma.InquiryOrderByWithRelationInput[];
export const summary = { id: true, name: true, inquiryType: true, workId: true, createdAt: true, status: true } as const;

// 現有 schema 沒有 Inquiry → OutboxEvent 關聯。唯讀對帳從詢價出發，才能發現零事件。
// 以游標分批檢查編號和事件狀態，只保留所求頁的編號，再取該頁的客戶摘要。
export async function reviewPage(tx: Prisma.TransactionClient, where: { status?: InquiryStatus }, page: number, limit: number) {
  const now = Date.now();
  const ids: string[] = [];
  const offset = (page - 1) * limit;
  let total = 0;
  let cursor: string | undefined;
  const batch = 250;
  while (true) {
    const rows: { id: string }[] = await tx.inquiry.findMany({
      where, orderBy, select: { id: true }, take: batch, ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    });
    for (const row of await withNotifications(tx, rows, now)) {
      if (!row.notifications.review) continue;
      if (total >= offset && ids.length < limit) ids.push(row.id);
      total++;
    }
    if (rows.length < batch) break;
    cursor = rows[rows.length - 1].id;
  }
  const items = ids.length ? await tx.inquiry.findMany({ where: { id: { in: ids } }, orderBy, select: summary }) : [];
  return { items: await withNotifications(tx, items, now), total, page, limit };
}
