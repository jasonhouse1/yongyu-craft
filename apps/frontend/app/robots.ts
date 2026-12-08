import type { MetadataRoute } from "next";

// BASE 與 layout.tsx 的 metadataBase、sitemap.ts 保持一致。
const BASE = "https://yongyucraft.com";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        // 後台與 API 不需被索引。
        disallow: ["/admin", "/api"],
      },
    ],
    sitemap: `${BASE}/sitemap.xml`,
    host: BASE,
  };
}
