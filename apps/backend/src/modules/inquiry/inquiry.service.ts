import { InquiryRepository, CreateInquiryInput } from "./inquiry.repository";

export class InquiryService {
  constructor(private readonly repo: InquiryRepository) {}

  async createInquiry(input: CreateInquiryInput, attempt?: string) {
    const result = await this.repo.create(input, attempt);
    if ("code" in result) return result;
    const { inquiry } = result;
    return { inquiryId: inquiry.id, createdAt: inquiry.createdAt.toISOString() };
  }
}
