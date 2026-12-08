/**
 * 品牌非翻譯資料（#64 S3-X01）。
 *
 * BRAND_FIGURES：About 頁的品牌數字是「業務主張」，不是翻譯資料——數值保留原頁原值，
 * **待 PO 內容核實**（本 PR 不新增、不修改任何承諾）；標籤文字走語言包 typed key。
 *
 * BRAND_DECOR：英文裝飾眉標。依品牌政策視為品牌標記、不隨語系翻譯，渲染時標 lang="en"
 * （讓報讀器以英文讀出）；若 PO 決定改為各語系翻譯，再移入語言包並經審核。
 */
export const BRAND_FIGURES = Object.freeze([
  { value: "2010", label: "about.statFounded" },
  { value: "300+", label: "about.statWorks" },
  { value: "18", label: "about.statSteps" },
  { value: "20+", label: "about.statYears" },
  { value: "100%", label: "about.statHandmade" },
  { value: "∞", label: "about.statPossibility" },
] as const);

export const BRAND_DECOR = Object.freeze({
  aboutEyebrow: "CRAFTSMANSHIP · SINCE TAIWAN",
  contactEyebrow: "CONTACT",
  lang: "en",
} as const);
