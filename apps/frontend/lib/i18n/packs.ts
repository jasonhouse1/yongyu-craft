/**
 * K13 本地版本化語言包：manifest 與受信任發布紀錄（#63 S1；#64 R02）。
 * - 內容來源仍是既有 messages/*.json（不搬動、不改內容）。
 * - 內容一改，contentHash 即不符 → verifyPack 拒絕（tests/i18n 守住），必須遞增 revision 並新增發布紀錄（經 PR 審查）。
 * - 發布紀錄是本地唯一的核准來源；pack 自身不帶核准。
 *   zh-TW：baseline 紀錄＝原站既有內容（不冒充人工翻譯核准）。
 *   en：status=draft、無紀錄 → 不可載入、不可公開（審核清單見 docs/planning/v2/w1-k13-runtime/en-review-checklist.md）。
 * - 遠端安全分發（後端/DB/CDN 簽章）不在本次授權內，見 S0 報告阻擋項。
 */
import type { PackManifest, PublicationRecord, ReviewerRegistry } from "./manifest";

const ZH_TW_SITE_R1 = "sha256-924a640ded7b7404d4a646f67e4d0aa67742c4da10bfe9a2b0b21600fa62a263";
/**
 * zh-TW revision 2（#64 About/Contact 掛載）：相對 r1 只有兩項變動——
 * (1) 移除 contact.emailValue／lineValue／whatsappValue（逐字搬到 lib/site/contact.ts，非翻譯資料）；
 * (2) 新增 langEntry.*（語言入口／目錄的 UI 標籤，繁中原文）。其他字句不變。
 */
const ZH_TW_SITE_R2 = "sha256-ab7d7258a1da29ef6b588f8a42523652b0428c22bd54779c6da3e6e023713546";
/**
 * zh-TW revision 3（#64 S3-X01）：相對 r2 只「新增」8 個 key，皆為 About／Contact 頁上原本硬編碼的繁中原句，逐字搬入：
 * about.statFounded／statWorks／statSteps／statYears／statHandmade／statPossibility、contact.workshop、common.back。
 * 既有值一字未改。
 */
const ZH_TW_SITE_R3 = "sha256-c405a78d060cfbe59061c31e66565c16b017e1ef74e4ee2d760207f6c792f788";
const EN_SITE_R1 = "sha256-5b2cbcd4af4c411c2cda7c877a3a23e2d9f5ebf1754c20f62f1502306eb23474";

export const PACK_MANIFESTS: Readonly<Record<string, PackManifest>> = Object.freeze({
  "public|zh-TW": Object.freeze({
    schema: 1, locale: "zh-TW", scope: "public", namespace: "site", revision: 3, contentHash: ZH_TW_SITE_R3, status: "published", access: "anonymous",
  }),
  "public|en": Object.freeze({
    schema: 1, locale: "en", scope: "public", namespace: "site", revision: 1, contentHash: EN_SITE_R1, status: "draft", access: "anonymous",
  }),
});

export const PUBLICATION_RECORDS: readonly PublicationRecord[] = Object.freeze([
  Object.freeze({
    kind: "baseline", reviewerId: "site-baseline", at: "2026-12-07T00:00:00.000Z",
    locale: "zh-TW", scope: "public", namespace: "site", revision: 1, contentHash: ZH_TW_SITE_R1, sourceHash: null,
  }),
  // r2：站方繁中原文（見 ZH_TW_SITE_R2 說明），隨 PR #64 審查；不涉及任何其他語系核准
  Object.freeze({
    kind: "baseline", reviewerId: "site-baseline", at: "2026-12-07T12:00:00.000Z",
    locale: "zh-TW", scope: "public", namespace: "site", revision: 2, contentHash: ZH_TW_SITE_R2, sourceHash: null,
  }),
  // r3：About／Contact 原硬編碼繁中原句逐字搬入（見 ZH_TW_SITE_R3 說明），隨 PR #64 審查
  Object.freeze({
    kind: "baseline", reviewerId: "site-baseline", at: "2026-12-07T14:00:00.000Z",
    locale: "zh-TW", scope: "public", namespace: "site", revision: 3, contentHash: ZH_TW_SITE_R3, sourceHash: null,
  }),
]);

/** 可信審核人名冊：目前沒有任何人完成語言包人工核准 → 空名冊（不預先放入任何人或 AI） */
export const REVIEWERS: ReviewerRegistry = Object.freeze({});

/**
 * 中央敏感 key（交易／法律／安全／錯誤）：非基線語系不得以回退頂替，缺自己的譯文時 resolve 直接拒絕、頁面不得發布。
 * 清單為模組私有的凍結陣列，只經 isSensitiveKey 查詢（#64 R2-01：不 export 可變 Set）。硬編碼文字抽離後逐批補入（S3）。
 */
const SENSITIVE_KEY_LIST: readonly string[] = Object.freeze([
  "inquiry.submit", "inquiry.submitting", "inquiry.successTitle", "inquiry.successMessage", "inquiry.errorMessage",
  "inquiry.email", "inquiry.phone", "inquiry.budgetRange", "works.inquiryLabel", "works.pricePrefix", "works.inquiryBtn",
]);

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_LIST.includes(key);
}

/** 唯讀副本（文件／測試用；改副本不影響判定） */
export function sensitiveKeyList(): string[] {
  return [...SENSITIVE_KEY_LIST];
}
