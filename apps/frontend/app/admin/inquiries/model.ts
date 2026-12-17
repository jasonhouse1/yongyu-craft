export const labels = {
  newInquiry: "新詢價", pending: "待處理", contacted: "已聯繫", replied: "已回覆",
  negotiating: "洽談中", completed: "已完成", closed: "已結案",
};
export type Status = keyof typeof labels;
export const statuses = Object.keys(labels) as Status[];
export const types = {
  artwork: "作品詢價", custom: "客製需求", appointment: "預約", corporate: "企業合作", international: "海外詢問",
};

export const mailLabels = {
  queued: "等待寄送", sending: "寄送中", accepted: "服務商已接受", failed: "寄送失敗", unknown: "結果不明",
  retrying: "等待重試", delayed: "排程延遲", missing: "缺少事件", duplicate: "事件重複",
  legacy: "舊版合併處理", legacyReview: "舊版待核對",
};

export type Summary = {
  notifications: { studio: keyof typeof mailLabels; customer: keyof typeof mailLabels; review: boolean };
  id: string;
  name: string;
  inquiryType: keyof typeof types;
  workId: string | null;
  status: Status;
  createdAt: string;
};
export type Detail = Summary & {
  email: string;
  message: string;
  phone: string | null;
  country: string | null;
  lineId: string | null;
  whatsapp: string | null;
  contactPreference: string | null;
  purpose: string | null;
  budgetRange: string | null;
  needsShipping: boolean;
  products?: { id: string; name: string }[];
  work: { id: string; categoryId: string; titleZh: string } | null;
  adminNote: string | null;
  updatedAt: string;
};
export const limit = 20;
export type Page = { items: Summary[]; page: number; total: number; limit: number };
export type Failure = "denied" | "missing" | "changed" | "limited" | "error";
export type Result<T> = { data: T } | { error: Failure };

export function typeLabel(row: Summary) {
  return row.inquiryType === "artwork" && !row.workId ? "一般詢價" : types[row.inquiryType];
}

export function localDate(value: string) {
  return new Date(value).toLocaleString("zh-TW", {
    timeZone: "Asia/Taipei", hourCycle: "h23", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

export function validSummary(row: Summary) {
  return typeof row?.id === "string" && !!row.id.trim() && typeof row.name === "string"
    && typeof row.notifications?.review === "boolean"
    && Object.hasOwn(mailLabels, row.notifications.studio) && Object.hasOwn(mailLabels, row.notifications.customer)
    && statuses.includes(row.status) && Object.hasOwn(types, row.inquiryType)
    && (row.workId === null || typeof row.workId === "string") && Number.isFinite(Date.parse(row.createdAt));
}

export function validPage(data: Page, page: number, status: Status | "") {
  if (data?.page !== page || data.limit !== limit || !Number.isSafeInteger(data.total) || data.total < 0
    || !Array.isArray(data.items)) return false;
  const expected = Math.min(limit, Math.max(0, data.total - (page - 1) * limit));
  return data.items.length === expected && data.items.every(item => validSummary(item) && (!status || item.status === status))
    && new Set(data.items.map(item => item.id)).size === expected;
}
