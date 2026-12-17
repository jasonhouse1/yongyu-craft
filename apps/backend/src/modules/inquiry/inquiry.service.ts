import { InquiryRepository, CreateInquiryInput } from "./inquiry.repository";
import { outboxProcessor } from "../../shared/outbox/outbox-processor";

export class InquiryService {
  constructor(private readonly repo: InquiryRepository) {}

  async createInquiry(input: CreateInquiryInput, attempt?: string) {
    const result = await this.repo.create(input, attempt);
    if ("code" in result) return result;
    const { inquiry } = result;
    const receipt = { inquiryId: inquiry.id, createdAt: inquiry.createdAt.toISOString() };
    if (!result.created) return receipt;

    // Publish the event with everything the notification/confirmation emails
    // need. The inquiry subscriber (registered at startup) sends them through
    // the outbox, so a transient email failure is retried instead of silently
    // lost — which previously meant a missed inquiry.
    await outboxProcessor.publish({
      aggregateType: "inquiry",
      aggregateId: inquiry.id,
      eventType: "INQUIRY_SUBMITTED",
      payload: {
        inquiryId: inquiry.id,
        name: inquiry.name,
        email: inquiry.email,
        phone: inquiry.phone ?? undefined,
        inquiryType: inquiry.inquiryType,
        message: inquiry.message,
        workId: inquiry.workId ?? undefined,
        budgetRange: inquiry.budgetRange ?? undefined,
      },
    }).catch(() => {
      // 建單已完成。排程本身失敗時沒有事件可重試，交由營運對帳，不能請客人重送。
      console.error("[Inquiry] notification enqueue failed", inquiry.id);
    });

    return receipt;
  }

  async getInquiry(id: string) {
    return this.repo.findById(id);
  }
}
