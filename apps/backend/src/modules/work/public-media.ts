import { z } from "zod";
import type { WorkImage } from "./work-snapshot";

const path = z.string().regex(/^\/media\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(webp|mp4)$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().trim().min(1);
export const mediaLedger = z.object({
  version: z.literal(1),
  revision: z.number().int().positive().safe().optional(),
  approvals: z.array(z.object({
    workId: text, url: path, sha256: digest, kind: z.enum(["image", "video"]),
    scope: z.literal("public-work"), approvedBy: text, approvedAt: z.string().datetime(),
    revokedAt: z.string().datetime().optional(),
  }).strict()),
  withdrawals: z.array(z.object({
    url: path, sha256: digest, withdrawnAt: z.string().datetime(), reason: text,
  }).strict()),
}).strict();

type Attachment = { id: string; status: string; coverImage: string; images?: unknown; videoUrl?: string | null };
type Media = { coverImage: string; images: WorkImage[]; videoUrl?: string };
export const mediaSelect = { id: true, status: true, coverImage: true, images: true, videoUrl: true } as const;

// 版本控管的過渡紀錄只保存授權證據。作品狀態及實際附掛關係永遠來自本次查詢。
export function createMediaPolicy(source: unknown) {
  const parsed = mediaLedger.safeParse(source);
  const data = parsed.success ? parsed.data : { approvals: [], withdrawals: [] };
  const versions = new Map<string, string>();
  const denied = new Set(data.withdrawals.map(item => item.url));
  const withdrawn = new Set(data.withdrawals.map(item => item.sha256));
  const grants = new Map<string, Map<string, number>>();
  for (const item of data.approvals) {
    const { url, workId, sha256, kind } = item;
    if ((kind === "image") !== url.endsWith(".webp") || withdrawn.has(sha256)
      || (versions.has(url) && versions.get(url) !== sha256)) denied.add(url);
    versions.set(url, sha256);
    const works = grants.get(url) ?? new Map<string, number>();
    // 同一關聯有歧義或已撤銷就拒絕，重新授權須使用新檔名。
    works.set(workId, works.has(workId) || item.revokedAt ? Infinity : Date.parse(item.approvedAt));
    grants.set(url, works);
  }

  function candidates(url: string) {
    if (denied.has(url)) return [];
    const now = Date.now();
    return [...(grants.get(url) ?? [])].filter(([, at]) => at <= now).map(([id]) => id);
  }

  function project(work: Attachment): Media {
    const result: Media = { coverImage: "", images: [] };
    if (work.status !== "published") return result;
    function allowed(value: unknown, extension: string) {
      if (typeof value !== "string" || !value.endsWith(extension) || denied.has(value)
        || !((grants.get(value)?.get(work.id) ?? Infinity) <= Date.now())) return;
      return value + "?v=" + versions.get(value);
    }
    result.coverImage = allowed(work.coverImage, ".webp") ?? "";
    if (Array.isArray(work.images)) {
      for (const item of work.images) {
        const url = allowed(item?.url, ".webp");
        if (!url) continue;
        // 不轉送任意 JSON、內部 id、說明或未審核的巢狀欄位。前端以作品名作替代文字。
        result.images.push({ id: String(result.images.length), url, sortOrder: result.images.length });
      }
    }
    const video = allowed(work.videoUrl, ".mp4");
    if (video) result.videoUrl = video;
    return result;
  }

  async function resolve(url: string, load: (ids: string[]) => Promise<Attachment[]>) {
    const ids = candidates(url);
    if (!ids.length) return;
    const sha256 = versions.get(url)!;
    const expected = url + "?v=" + sha256;
    for (const work of await load(ids)) {
      const media = project(work);
      if (media.coverImage === expected || media.videoUrl === expected
        || media.images.some(image => image.url === expected)) return { sha256 };
    }
  }
  return { project, resolve, candidates };
}

export type ProjectMedia = ReturnType<typeof createMediaPolicy>["project"];

export const cardSelect = { ...mediaSelect, slug: true, titleZh: true, titleEn: true, categoryId: true } as const;
export function publicCard(work: Attachment & { titleZh: string; categoryId: string; slug?: string; titleEn?: string | null }, project: ProjectMedia) {
  const { id, titleZh, categoryId, slug, titleEn } = work;
  const { coverImage, images } = project(work);
  return { id, titleZh, categoryId, slug, titleEn, coverImage, images };
}
