/**
 * 暫用（概念）商品視覺 fallback。
 *
 * 作品在後台還沒有上傳真實照片（coverImage 為空）時，前端用這裡的概念圖顯示，
 * 取代原本的「標題首字」佔位，提升視覺質感。
 *
 * ⚠️ 這些是 AI 生成的「概念/代表性」視覺，非實際販售珠寶的照片。
 * 正式成交前應由老闆以實拍照片取代（後台上傳 coverImage 後即自動覆蓋本 fallback），
 * 確保客人收到的與看到的一致。
 */
const STAND_IN_BY_TITLE: Record<string, string> = {
  流光戒指: "/images/works/liuguang-ring.png",
  星軌項鍊: "/images/works/xinggui-necklace.png",
  山嵐手環: "/images/works/shanlan-bracelet.png",
  水滴耳環: "/images/works/shuidi-earring.png",
};

/** 所有已知概念暫用圖路徑集合，用來判斷某個 URL 是否為 AI 示意圖。 */
const STAND_IN_PATHS = new Set<string>(Object.values(STAND_IN_BY_TITLE));

/**
 * 判斷某個圖片 URL 是否為已知的 AI 概念示意圖。
 * 用於 SEO/分享：即使 coverImage 有值，若它其實是示意圖路徑，也不得當成實拍照輸出。
 */
export function isConceptStandIn(url: string | null | undefined): boolean {
  return !!url && STAND_IN_PATHS.has(url);
}

/** 作品沒有真實封面時回傳概念暫用圖路徑；沒有對應則回傳 ""（續用原佔位）。 */
export function standInImageFor(work: { titleZh: string }): string {
  return STAND_IN_BY_TITLE[work.titleZh] ?? "";
}

/** coverImage 優先，否則用概念暫用圖。 */
export function workImageFor(work: { titleZh: string; coverImage: string }): string {
  return work.coverImage || standInImageFor(work);
}
