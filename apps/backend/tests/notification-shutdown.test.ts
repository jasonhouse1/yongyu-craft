import { afterEach, expect, it, vi } from "vitest";
import { processInquiryMail } from "../src/modules/inquiry/inquiry.subscribers";
import { queued, studio } from "../src/modules/inquiry/inquiry.events";
import { emailService } from "../src/shared/email/email.service";

const boundary = vi.hoisted(() => ({
  events: vi.fn(), claim: vi.fn(), authorize: vi.fn(), finish: vi.fn(),
}));
vi.mock("../src/shared/db/prisma", () => ({
  prisma: {
    inquiry: { findUnique: async () => ({ id: "test", email: "test@example.invalid" }) },
    outboxEvent: { findMany: boundary.events },
  },
}));
vi.mock("../src/modules/inquiry/inquiry-mail-claim", () => ({
  claimIfUnique: boundary.claim, authorizeDelivery: boundary.authorize, finishClaim: boundary.finish,
  expireClaims: async () => {}, mailScope: { aggregateType: "inquiry" },
}));
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.clearAllMocks(); });

const event = { eventId: "sample", eventType: studio, aggregateId: "test", retryCount: 0 };

it("寄件逾時轉不確定，底層仍在途不能排空，遲到成功不覆寫也不重送", async () => {
  vi.useFakeTimers();
  let saved = queued;
  boundary.events.mockImplementation(async ({ where }) => where.status === saved ? [event] : []);
  boundary.claim.mockResolvedValue(event);
  boundary.authorize.mockResolvedValue(100000);
  boundary.finish.mockImplementation(async (_claim, data) => { saved = data.status; });
  let complete!: () => void;
  const transport = new Promise<void>(resolve => { complete = resolve; });
  const send = vi.spyOn(emailService, "sendInquiryNotification").mockReturnValue(transport);
  let drained = false;
  const run = processInquiryMail(() => false, { deliveryMs: 100, ackAndMarginMs: 50 })
    .then(() => { drained = true; });
  await vi.advanceTimersByTimeAsync(101);
  expect(boundary.finish).toHaveBeenCalledWith(event, expect.objectContaining({
    status: "unknown", errorMessage: "UNCONFIRMED",
  }));
  expect(drained).toBe(false);
  complete();
  await run;
  await processInquiryMail();
  await processInquiryMail();
  expect(send).toHaveBeenCalledTimes(1);
  expect(boundary.finish).toHaveBeenCalledTimes(1);
  expect(saved).toBe("unknown");
});

it("停止時認領才回來，交班標明未呼叫寄件，不啟動下一封", async () => {
  let stopping = false;
  boundary.events.mockResolvedValue([event, { ...event, eventId: "second" }]);
  boundary.claim.mockImplementation(async () => { stopping = true; return event; });
  const send = vi.spyOn(emailService, "sendInquiryNotification").mockResolvedValue(undefined);
  await processInquiryMail(() => stopping);
  expect(boundary.claim).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  expect(boundary.finish).toHaveBeenCalledWith(event, { status: "unknown", errorMessage: "STOP_BEFORE_SEND" }, true);
});
