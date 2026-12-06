import type { Metadata } from "next";
import { categoryLabel } from "./categories";
import { isConceptStandIn } from "./standInImages";
import type { WorkSnapshot } from "./api";

/**
 * 由作品資料組出詳情頁的 SEO／分享 metadata（純函式，便於隔離測試）。
 *
 * 規則：
 * - canonical 一律用「查到的」work.categoryId/work.id（安全編碼），
 *   與站內詳情連結契約（/works/:categoryId/:id）一致；不使用請求端 params，
 *   因此錯誤 category 或以 slug 進站都指向同一個正確 canonical，不用外來 Host。
 * - 分享預覽圖只在「真實上傳封面」時輸出：coverImage 有值且不是已知 AI 示意圖。
 *   無已確認封面（空或示意圖）→ 不輸出商品圖、退回一般 summary 卡，
 *   避免以示意圖冒充實際販售珠寶（集團鐵則）。素材 provenance 另案、不新增 schema。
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

  // coverImage 有值「且」不是已知示意圖，才視為可公開分享的真實封面。
  const hasRealCover = Boolean(work.coverImage) && !isConceptStandIn(work.coverImage);

  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      type: "article",
      title,
      description,
      url: canonical,
      ...(hasRealCover ? { images: [{ url: work.coverImage, alt: work.titleZh }] } : {}),
    },
    twitter: {
      card: hasRealCover ? "summary_large_image" : "summary",
      title,
      description,
      ...(hasRealCover ? { images: [work.coverImage] } : {}),
    },
  };
}
