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

/** 作品沒有真實封面時回傳概念暫用圖路徑；沒有對應則回傳 ""（續用原佔位）。 */
export function standInImageFor(work: { titleZh: string }): string {
  return STAND_IN_BY_TITLE[work.titleZh] ?? "";
}

/** coverImage 優先，否則用概念暫用圖。 */
export function workImageFor(work: { titleZh: string; coverImage: string }): string {
  return work.coverImage || standInImageFor(work);
}
