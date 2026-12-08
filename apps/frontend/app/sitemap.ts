import type { MetadataRoute } from "next";
import { getWorks, type WorkSnapshot } from "@/lib/api";

// 讓搜尋引擎能收錄每件作品頁。BASE 與 layout.tsx 的 metadataBase 保持一致。
const BASE = "https://yongyucraft.com";

// 定期重建，讓新上架作品自動進 sitemap。
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${BASE}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${BASE}/works`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${BASE}/about`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${BASE}/contact`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${BASE}/inquiry`, changeFrequency: "monthly", priority: 0.5 },
  ];

  // 分頁抓齊所有作品；後端或網路異常時回靜態路由即可，不讓 sitemap 整個失敗。
  let works: WorkSnapshot[] = [];
  try {
    const first = await getWorks({ page: 1, limit: 100 });
    works = first.items;
    const perPage = first.limit || 100;
    const totalPages = Math.min(50, Math.max(1, Math.ceil(first.total / perPage)));
    for (let page = 2; page <= totalPages; page++) {
      const next = await getWorks({ page, limit: perPage });
      if (next.items.length === 0) break;
      works = works.concat(next.items);
    }
  } catch {
    works = [];
  }

  const workRoutes: MetadataRoute.Sitemap = works.map((w) => ({
    url: `${BASE}/works/${w.categoryId}/${w.id}`,
    lastModified: w.updatedAt ? new Date(w.updatedAt) : undefined,
    changeFrequency: "monthly",
    priority: 0.7,
  }));

  return [...staticRoutes, ...workRoutes];
}
