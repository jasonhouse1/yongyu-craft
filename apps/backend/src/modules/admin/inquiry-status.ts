import { Prisma, type InquiryStatus } from "../../../generated/prisma/client";
import { prisma } from "../../shared/db/prisma";

type Change = {
  where: { id: string; updatedAt?: Date };
  data: { status: InquiryStatus; adminNote?: string };
};

// Prisma 的 InquiryStatus.newInquiry 對應資料庫列舉值 new。
// timestamp(3) without time zone 以 UTC 儲存，版本比較不受連線時區影響。
export async function updateInquiryStatus({ where, data }: Change) {
  if (data.adminNote !== undefined && !where.updatedAt) throw Error("VERSION_REQUIRED");
  const status = data.status === "newInquiry" ? "new" : data.status;
  const note = data.adminNote === undefined ? Prisma.empty : Prisma.sql`, "adminNote" = ${data.adminNote}`;
  const match = where.updatedAt
    ? Prisma.sql`AND "updatedAt" = ${where.updatedAt.toISOString()}::timestamp(3)`
    : Prisma.empty;
  const count = await prisma.$executeRaw`
    UPDATE "inquiries"
       SET "status" = ${status}::"InquiryStatus"${note},
           "updatedAt" = GREATEST(
             date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC'),
             "updatedAt" + INTERVAL '1 millisecond'
           )
     WHERE "id" = ${where.id} ${match}
  `;
  return { count };
}
