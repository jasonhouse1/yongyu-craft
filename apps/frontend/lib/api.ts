import { hasMediaGate, withoutMedia } from "./media-protocol";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

export interface WorkSnapshot {
  id: string;
  slug: string;
  titleZh: string;
  titleEn?: string;
  subtitleZh?: string;
  descriptionZh: string;
  descriptionEn?: string;
  storyZh?: string;
  categoryId: string;
  materials: string[];
  techniques: string[];
  dimensions?: string;
  weight?: string;
  year?: string;
  priceType: "fixed" | "range" | "inquiry";
  price?: number;
  priceMin?: number;
  priceMax?: number;
  currency: string;
  isAvailable: boolean;
  isCustomizable: boolean;
  isFeatured: boolean;
  coverImage: string;
  images: { id: string; url: string; altZh?: string; sortOrder: number }[];
  videoUrl?: string;
  aiSummaryZh?: string;
  aiKnowledgeZh?: string;
  careInstructionsZh?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkListResponse {
  items: WorkSnapshot[];
  total: number;
  page: number;
  limit: number;
}

export async function getWorks(params?: {
  categoryId?: string;
  isFeatured?: boolean;
  page?: number;
  limit?: number;
}): Promise<WorkListResponse> {
  const url = new URL(`${API_URL}/api/works`);
  if (params?.categoryId) url.searchParams.set("categoryId", params.categoryId);
  if (params?.isFeatured) url.searchParams.set("isFeatured", "true");
  if (params?.page) url.searchParams.set("page", String(params.page));
  if (params?.limit) url.searchParams.set("limit", String(params.limit));

  const res = await fetch(url.toString(), { cache: "no-store" });
  if (!res.ok) throw new Error(`Failed to fetch works: ${res.status}`);
  const list: WorkListResponse = await res.json();
  return hasMediaGate(res) ? list : { ...list, items: list.items.map(withoutMedia) };
}

export async function getWork(id: string): Promise<WorkSnapshot | null> {
  if (!id.trim() || [".", "..", "featured", "search"].includes(id.toLowerCase())) {
    throw new Error("Invalid work detail path");
  }
  const res = await fetch(`${API_URL}/api/works/${encodeURIComponent(id)}`, {
    cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to fetch work: ${res.status}`);
  const work = await res.json();
  if (!validWorkDetail(work)) throw new Error("Invalid work detail response");
  return hasMediaGate(res) ? work : withoutMedia(work);
}

function validWorkDetail(work: WorkSnapshot | null): work is WorkSnapshot {
  if (!work || typeof work !== "object") return false;
  const nonEmpty = (value: unknown) => typeof value === "string" && Boolean(value.trim());
  const texts = (value: unknown) => Array.isArray(value) && value.every(item => typeof item === "string");
  return nonEmpty(work.id) && nonEmpty(work.slug) && nonEmpty(work.categoryId) && nonEmpty(work.titleZh)
    && typeof work.descriptionZh === "string" && typeof work.coverImage === "string"
    && typeof work.currency === "string" && ["fixed", "range", "inquiry"].includes(work.priceType)
    && typeof work.isAvailable === "boolean" && typeof work.isCustomizable === "boolean"
    && texts(work.materials) && texts(work.techniques)
    && [work.subtitleZh, work.storyZh, work.dimensions, work.weight, work.year, work.videoUrl]
      .every(value => value === undefined || typeof value === "string")
    && Array.isArray(work.images) && work.images.every(image => image && nonEmpty(image.url)
      && (image.altZh === undefined || typeof image.altZh === "string"));
}

export async function getFeaturedWorks(): Promise<WorkSnapshot[]> {
  const res = await fetch(`${API_URL}/api/works/featured`, {
    cache: "no-store",
  });
  if (!res.ok) return [];
  const data = await res.json();
  const items: WorkSnapshot[] = data.items ?? [];
  return hasMediaGate(res) ? items : items.map(withoutMedia);
}

// 與後端 express.json 的 100 KiB 請求上限一致。
export const INQUIRY_BODY_LIMIT = 102_400;

export class InquiryError extends Error {
  constructor(public readonly code: "email" | "work" | "conflict" | "limit" | "size" | "unknown") {
    super(code);
  }
}

export async function submitInquiry(data: {
  name: string;
  email: string;
  phone?: string;
  lineId?: string;
  whatsapp?: string;
  country?: string;
  inquiryType?: string;
  workId?: string;
  budgetRange?: string;
  message: string;
  needsShipping?: boolean;
  contactPreference?: string;
}, attempt: string): Promise<{ inquiryId: string; createdAt: string }> {
  const body = JSON.stringify(data);
  if (new TextEncoder().encode(body).length > INQUIRY_BODY_LIMIT) throw new InquiryError("size");
  const res = await fetch(`${API_URL}/api/inquiries`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": attempt },
    body,
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  const result = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 400 && result?.details?.fieldErrors?.email?.length) throw new InquiryError("email");
    if (result?.code === "WORK_UNAVAILABLE") throw new InquiryError("work");
    if (result?.code === "ATTEMPT_CONFLICT") throw new InquiryError("conflict");
    if (res.status === 413) throw new InquiryError("size");
    if (res.status === 429) throw new InquiryError("limit");
    throw new InquiryError("unknown");
  }
  if (typeof result?.inquiryId !== "string" || !result.inquiryId.trim()
    || typeof result.createdAt !== "string" || !result.createdAt.trim()) throw new InquiryError("unknown");
  return result;
}
