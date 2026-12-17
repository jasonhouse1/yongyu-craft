import { createHash } from "node:crypto";
import { prisma } from "../../shared/db/prisma";

export type InquiryTypeValue =
  | "artwork"
  | "custom"
  | "appointment"
  | "corporate"
  | "international";

export type InquiryStatusValue =
  | "newInquiry"
  | "contacted"
  | "negotiating"
  | "completed"
  | "closed";

export interface CreateInquiryInput {
  name: string;
  email: string;
  phone?: string;
  lineId?: string;
  whatsapp?: string;
  country?: string;
  inquiryType: InquiryTypeValue;
  workId?: string;
  budgetRange?: string;
  purpose?: string;
  message: string;
  needsShipping?: boolean;
  contactPreference?: string;
}

// 將一次送出的隨機識別轉為獨立命名空間的 UUID。由既有主鍵處理跨程序競爭。
function inquiryId(attempt: string) {
  const bytes = createHash("sha256").update("inquiry:" + attempt.toLowerCase()).digest();
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return [bytes.subarray(0, 4), bytes.subarray(4, 6), bytes.subarray(6, 8),
    bytes.subarray(8, 10), bytes.subarray(10, 16)].map(part => part.toString("hex")).join("-");
}

export class InquiryRepository {
  async create(input: CreateInquiryInput, attempt?: string) {
    const id = attempt ? inquiryId(attempt) : undefined;
    const fields = {
      name: input.name,
      email: input.email,
      phone: input.phone ?? null,
      lineId: input.lineId ?? null,
      whatsapp: input.whatsapp ?? null,
      country: input.country ?? null,
      inquiryType: input.inquiryType,
      workId: input.workId ?? null,
      budgetRange: input.budgetRange ?? null,
      purpose: input.purpose ?? null,
      message: input.message,
      needsShipping: input.needsShipping ?? false,
      contactPreference: input.contactPreference ?? null,
    };
    const replay = async (recordId: string) => {
      const inquiry = await this.findById(recordId);
      if (!inquiry) return null;
      const keys = Object.keys(fields) as (keyof typeof fields)[];
      return keys.every(key => inquiry[key] === fields[key])
        ? { inquiry, created: false } as const
        : { code: "ATTEMPT_CONFLICT" } as const;
    };

    // 即使作品稍後下架，已收件的重試仍應拿到原本的成功回覆。
    const previous = id && await replay(id);
    if (previous) return previous;
    if (input.workId && !await prisma.work.findFirst({
      where: { id: input.workId, status: "published" }, select: { id: true },
    })) return { code: "WORK_UNAVAILABLE" } as const;

    try {
      const inquiry = await prisma.inquiry.create({
        data: { ...fields, ...(id && { id }), status: "newInquiry" },
      });
      return { inquiry, created: true } as const;
    } catch (error) {
      if (id && (error as { code?: string } | null)?.code === "P2002") {
        const concurrent = await replay(id);
        if (concurrent) return concurrent;
      }
      throw error;
    }
  }

  async findById(id: string) {
    return prisma.inquiry.findUnique({ where: { id } });
  }

  async findAll(options?: {
    status?: InquiryStatusValue;
    page?: number;
    limit?: number;
  }) {
    const page = options?.page ?? 1;
    const limit = options?.limit ?? 20;
    const skip = (page - 1) * limit;

    const where = options?.status ? { status: options.status } : {};

    const [items, total] = await Promise.all([
      prisma.inquiry.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.inquiry.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async updateStatus(
    id: string,
    status: InquiryStatusValue,
    adminNote?: string
  ) {
    return prisma.inquiry.update({
      where: { id },
      data: {
        status,
        adminNote: adminNote ?? undefined,
        repliedAt: status === "contacted" ? new Date() : undefined,
      },
    });
  }
}
