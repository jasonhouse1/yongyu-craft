/**
 * 頁面文字需求登錄（#64 R2-02）：每個已接入 K13 的路由，其字典 key 需求固定在這裡（經 PR 審查），
 * 不由請求或呼叫端傳入任意子集。頁面 SEO 語系只依這份登錄計算。
 * 注意：這只涵蓋「字典文字」。非 zh 語系開通前，仍需 A/F/H 建立受信任頁面發布清單
 * （含硬編碼、動態/敏感內容、metadata 與 source revision）；現階段非 zh 一律不開。
 */
import type { MessageKey } from "./translator";

export const PAGE_KEYS = Object.freeze({
  about: Object.freeze([
    "nav.brand", "nav.works", "nav.about", "nav.contact",
    "langEntry.indexOpen", "langEntry.index", "langEntry.close", "langEntry.languageOpen", "langEntry.language",
    "langEntry.switching", "langEntry.switched", "langEntry.failed", "langEntry.retry",
    "about.title", "about.subtitle", "about.story", "about.storyBody", "about.craftsmanship", "about.craftBody",
    "about.values", "about.value1", "about.value1Body", "about.value2", "about.value2Body", "about.value3", "about.value3Body",
    "about.statFounded", "about.statWorks", "about.statSteps", "about.statYears", "about.statHandmade", "about.statPossibility", "common.back",
  ] as const satisfies readonly MessageKey[]),
  contact: Object.freeze([
    "nav.brand", "nav.works", "nav.about", "nav.contact",
    "langEntry.indexOpen", "langEntry.index", "langEntry.close", "langEntry.languageOpen", "langEntry.language",
    "langEntry.switching", "langEntry.switched", "langEntry.failed", "langEntry.retry",
    "contact.title", "contact.subtitle", "contact.email", "contact.line", "contact.whatsapp", "contact.or", "contact.inquiryBtn",
    "contact.workshop", "common.back",
  ] as const satisfies readonly MessageKey[]),
});

export type PageId = keyof typeof PAGE_KEYS;
