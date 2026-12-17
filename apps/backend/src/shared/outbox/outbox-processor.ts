// apps/backend/src/shared/outbox/outbox-processor.ts
import { createPollLoop } from "./poll-loop";
import { prisma } from "../db/prisma";

type EventHandler = (event: {
  eventId: string;
  topic: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: unknown;
}) => Promise<void>;

export class OutboxProcessor {
  private handlers: Map<string, EventHandler[]> = new Map();
  private readonly loop: ReturnType<typeof createPollLoop>;
  private readonly maxRetries: number;

  constructor(options?: { pollIntervalMs?: number; maxRetries?: number }) {
    this.maxRetries = options?.maxRetries ?? 3;
    this.loop = createPollLoop(shouldStop => this.processPending(shouldStop), options?.pollIntervalMs);
  }

  subscribe(eventType: string, handler: EventHandler): void {
    const existing = this.handlers.get(eventType) ?? [];
    existing.push(handler);
    this.handlers.set(eventType, existing);
  }

  start(): void { this.loop.start(); }

  stop(): void { this.loop.stopScheduling(); }

  drain(): Promise<void> { return this.loop.drain(); }

  async publish(event: {
    topic?: string;
    aggregateType: string;
    aggregateId: string;
    eventType: string;
    payload: unknown;
    correlationId?: string;
    causationId?: string;
  }): Promise<void> {
    await prisma.outboxEvent.create({
      data: {
        topic: event.topic ?? "default",
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        eventType: event.eventType,
        payload: event.payload as object,
        correlationId: event.correlationId ?? crypto.randomUUID(),
        causationId: event.causationId ?? null,
        status: "pending",
      },
    });
  }

  private async processPending(shouldStop: () => boolean): Promise<void> {
    const events = await prisma.outboxEvent.findMany({
      where: {
        status: "pending",
        aggregateType: { not: "inquiry" },
        retryCount: { lt: this.maxRetries },
      },
      orderBy: { createdAt: "asc" },
      take: 10,
    });

    for (const event of events) {
      if (shouldStop()) break;
      const handlers = this.handlers.get(event.eventType) ?? [];
      try {
        for (const handler of handlers) {
          await handler({
            eventId: event.eventId,
            topic: event.topic,
            aggregateType: event.aggregateType,
            aggregateId: event.aggregateId,
            eventType: event.eventType,
            payload: event.payload,
          });
        }
        await prisma.outboxEvent.update({
          where: { eventId: event.eventId },
          data: { status: "processed", processedAt: new Date() },
        });
      } catch (err) {
        await prisma.outboxEvent.update({
          where: { eventId: event.eventId },
          data: {
            retryCount: { increment: 1 },
            lastRetryAt: new Date(),
            errorMessage: err instanceof Error ? err.message : String(err),
            status:
              event.retryCount + 1 >= this.maxRetries ? "failed" : "pending",
          },
        });
      }
    }
  }
}

export const outboxProcessor = new OutboxProcessor();
