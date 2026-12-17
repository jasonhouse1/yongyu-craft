import { randomUUID } from "node:crypto";

export const studio = "INQUIRY_STUDIO";
export const customer = "INQUIRY_CONFIRMATION";
export const legacy = "INQUIRY_SUBMITTED";
export const queued = "inquiry_queued";
export const sending = "inquiry_sending";
export const attempts = 3;
export const leaseMs = 300_000;

// 舊版輪詢只取 pending。專用狀態避免舊程序把未認得的事件直接標記成功。
export function mailEvents(id: string) {
  const correlationId = randomUUID();
  return [studio, customer].map(eventType => ({
    aggregateType: "inquiry", aggregateId: id, eventType, correlationId,
    topic: "inquiry.mail.v2", status: queued, payload: { version: 2 },
  }));
}
export type MailCandidate = { eventId: string; aggregateId: string; eventType: string; retryCount: number };

export function classifyMailGroup<T extends { eventType: string }>(events: T[]) {
  const studioEvents = events.filter(event => event.eventType === studio);
  const customerEvents = events.filter(event => event.eventType === customer);
  const legacyEvents = events.filter(event => event.eventType === legacy);
  const mixed = legacyEvents.length > 1
    || (legacyEvents.length === 1 && studioEvents.length + customerEvents.length > 0);
  return {
    studioEvents, customerEvents, legacyEvents,
    reason(eventType: string) {
      if (mixed) return "LEGACY_MIXED";
      const channel = eventType === studio ? studioEvents : customerEvents;
      return channel.length > 1 ? "DUPLICATE_EVENT" : undefined;
    },
  };
}
