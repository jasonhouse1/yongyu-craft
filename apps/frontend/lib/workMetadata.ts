import type { Metadata } from "next";
import { categoryLabel } from "./categories";
import type { WorkSnapshot } from "./api";

/**
 * 由作品資料組出詳情頁的 SEO／分享 metadata（純函式，便於隔離測試）。
 *
 * 規則：
 * - canonical 一律用「查到的」work.categoryId/work.id（安全編碼），
 *   與站內詳情連結契約（/works/:categoryId/:id）一致；不使用請求端 params，
 *   因此錯誤 category 或以 slug 進站都指向同一個正確 canonical，不用外來 Host。
 * - **預設不輸出商品分享圖**：只保留 title/description/canonical 與 summary 卡。
 *   原因（集團鐵則）：目前沒有「PO 核准攝影」的 provenance 訊號——coverImage 可能是
 *   AI 示意圖（含其絕對 URL 形式）、/media 上傳（上傳≠已核准攝影）或未知來源圖；
 *   任何一種被輸出成 OG/Twitter 大圖，就等於以非實拍冒充實際販售珠寶。
 *   在建立 PO 核准證據機制之前（不新增 schema、不建無證據白名單），一律不輸出商品圖。
 */
export function buildWorkMetadata(work: WorkSnapshot | null): Metadata {
  if (!work) {
    return { title: "找不到作品" };
  }

  const title = work.subtitleZh ? `${work.titleZh}—${work.subtitleZh}` : work.titleZh;

  const rawDesc = (work.descriptionZh || "").replace(/\s+/g, " ").trim();
  const description =
    rawDesc.length > 0
      ? rawDesc.length > 150
        ? `${rawDesc.slice(0, 150)}…`
        : rawDesc
      : `${categoryLabel(work.categoryId)}｜${work.materials.join("、") || "手工金工"}。永裕工藝手作珠寶。`;

  const canonical = `/works/${encodeURIComponent(work.categoryId)}/${encodeURIComponent(work.id)}`;

  // 不輸出任何商品分享圖（見檔頭規則）：只給純文字 summary 卡。
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      type: "article",
      title,
      description,
      url: canonical,
    },
    twitter: {
      card: "summary",
      title,
      description,
    },
  };
}
