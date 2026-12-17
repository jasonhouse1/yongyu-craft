import { randomUUID } from "node:crypto";

export const studio = "INQUIRY_STUDIO";
export const customer = "INQUIRY_CONFIRMATION";
export const legacy = "INQUIRY_SUBMITTED";
export const queued = "inquiry_queued";
export const sending = "inquiry_sending";
export const attempts = 3;

// 舊版輪詢只取 pending。專用狀態避免舊程序把未認得的事件直接標記成功。
export function mailEvents(id: string) {
  const correlationId = randomUUID();
  return [studio, customer].map(eventType => ({
    aggregateType: "inquiry", aggregateId: id, eventType, correlationId,
    topic: "inquiry.mail.v2", status: queued, payload: { version: 2 },
  }));
}
