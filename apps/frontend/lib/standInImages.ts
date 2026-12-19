import type { WorkSnapshot } from "./api";
import { isPublishedMedia } from "./approvedWorkMedia";

// 這四個舊檔是概念圖。即使從後台以絕對網址或帶版本參數的網址傳回，也不放進商品圖廊。
const CONCEPT_FILES = new Set([
  "liuguang-ring.png",
  "xinggui-necklace.png",
  "shanlan-bracelet.png",
  "shuidi-earring.png",
]);

export function isConceptStandIn(url: string): boolean {
  try {
    const path = decodeURIComponent(new URL(url, "https://example.invalid").pathname);
    return CONCEPT_FILES.has(path.split("/").pop()?.toLowerCase() ?? "");
  } catch {
    // 無法解析的網址也不作為作品照片。
    return true;
  }
}

export type WorkMedia = Pick<WorkSnapshot, "id" | "coverImage" | "titleZh"> & Partial<Pick<WorkSnapshot, "images">>;

/** 封面優先，接著沿用後台圖廊順序。無可用圖片時回傳空陣列。 */
export function workImagesFor(work: WorkMedia, approved?: readonly string[]) {
  const images: { url: string; altZh?: string }[] = [];
  const seen = new Set<string>();
  for (const image of [
    { url: work.coverImage, altZh: work.titleZh },
    ...(work.images ?? []),
  ]) {
    const url = typeof image?.url === "string" ? image.url.trim() : "";
    if (!url || seen.has(url) || !(approved ? approved.includes(url) : isPublishedMedia(work.id, url, "image")) || isConceptStandIn(url)) continue;
    seen.add(url);
    images.push({ url, altZh: image.altZh || work.titleZh });
  }
  return images;
}

export function workVideoFor(work: Pick<WorkSnapshot, "id" | "videoUrl">) {
  const url = work.videoUrl?.trim();
  return url && isPublishedMedia(work.id, url, "video") ? url : undefined;
}