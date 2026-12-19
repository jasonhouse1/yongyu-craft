import { expect, it, vi } from "vitest";
import { Prisma } from "../generated/prisma/client";
import { updateInquiryStatus } from "../src/modules/admin/inquiry-status";

const execute = vi.hoisted(() => vi.fn());
vi.mock("../src/shared/db/prisma", () => ({ prisma: { $executeRaw: execute } }));

it("候選 SQL 只繫結參數，清空與省略備註分開，版本使用當列及 DB 毫秒", async () => {
  const id = "synthetic-id";
  const updatedAt = new Date("2035-01-01T23:59:59.007Z");
  execute.mockImplementation((strings: TemplateStringsArray, ...args: unknown[]) => {
    const query = Prisma.sql(strings, ...args);
    expect(query.text.match(/\bUPDATE\b/g)).toHaveLength(1);
    expect(query.text).toContain("clock_timestamp() AT TIME ZONE 'UTC'");
    expect(query.text).toContain('"updatedAt" + INTERVAL \'1 millisecond\'');
    expect(query.text).toContain("GREATEST(");
    expect(query.text).not.toContain("repliedAt");
    expect(query.text).not.toContain(id);
    return 1;
  });
  const last = () => {
    const [strings, ...values] = execute.mock.calls.at(-1)!;
    return Prisma.sql(strings, ...values);
  };
  await expect(updateInquiryStatus({ where: { id }, data: { status: "pending", adminNote: "" } }))
    .rejects.toThrow("VERSION_REQUIRED");
  expect(execute).not.toHaveBeenCalled();
  await updateInquiryStatus({ where: { id }, data: { status: "newInquiry" } });
  expect(last().text).not.toContain("adminNote");
  expect(last().values).toEqual(["new", id]);
  await updateInquiryStatus({ where: { id, updatedAt }, data: { status: "closed" } });
  expect(last().values).toEqual(["closed", id, updatedAt.toISOString()]);
  for (const adminNote of ["", "測試 ' 文字"]) {
    await updateInquiryStatus({ where: { id, updatedAt }, data: { status: "replied", adminNote } });
    expect(last().text).toContain('AND "updatedAt" = $4::timestamp(3)');
    expect(last().values).toEqual(["replied", adminNote, id, updatedAt.toISOString()]);
  }
});
