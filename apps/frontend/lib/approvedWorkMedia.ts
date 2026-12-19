import { publishedPath } from "./media-path";

// 授權紀錄只在後端。這裡拒絕舊版原始資料及非受控來源，避免把授權清冊打包到瀏覽器。
export function isPublishedMedia(_workId: string, url: string, kind: "image" | "video") {
  return publishedPath(url, kind);
}
