/**
 * K13 本地版本化語言包 manifest（#63 S1：「可先採本地版本化核准 packs」）。
 * - 內容來源仍是既有 messages/*.json（不搬動、不改內容），manifest 只記錄版本、雜湊與核准證據。
 * - 內容一改，contentHash 即不符 → verifyPack 拒絕（測試 i18n-packs 會守住），必須重新核准並遞增 revision。
 * - zh-TW：既有公開基線（baseline 證據＝原站內容，不冒充人工翻譯核准）。
 * - en：status=draft、無核准證據 → 不可載入、不可公開（缺 31 key；待人工審核清單見 docs/planning/v2/w1-k13-runtime）。
 * - 真正安全的遠端分發（後端/DB/CDN 簽章）不在本次授權內，列為依賴，見 S0 報告。
 */
import type { PackManifest, ReviewerRegistry } from "./manifest";

export const PACK_MANIFESTS: Readonly<Record<string, PackManifest>> = Object.freeze({
  "public|zh-TW": Object.freeze({
    schema: 1, locale: "zh-TW", scope: "public", namespace: "site", revision: 1,
    contentHash: "sha256-924a640ded7b7404d4a646f67e4d0aa67742c4da10bfe9a2b0b21600fa62a263",
    status: "published", access: "anonymous",
    approval: Object.freeze({
      kind: "baseline", reviewerId: "site-baseline", at: "2026-12-07T00:00:00.000Z", revision: 1,
      contentHash: "sha256-924a640ded7b7404d4a646f67e4d0aa67742c4da10bfe9a2b0b21600fa62a263",
    }),
  }),
  "public|en": Object.freeze({
    schema: 1, locale: "en", scope: "public", namespace: "site", revision: 1,
    contentHash: "sha256-5b2cbcd4af4c411c2cda7c877a3a23e2d9f5ebf1754c20f62f1502306eb23474",
    status: "draft", access: "anonymous",
  }),
});

/** 可信審核人名冊：目前沒有任何人完成語言包人工核准 → 空名冊（不預先放入任何人或 AI） */
export const REVIEWERS: ReviewerRegistry = Object.freeze({});

/**
 * 敏感 key（交易／法律／安全／錯誤）：非基線語系缺自己的已驗證譯文時，頁面不得發布。
 * 依 S0 盤點的字典部分列出；硬編碼文字抽離後再逐批補入（S3）。
 */
export const SENSITIVE_KEYS: ReadonlySet<string> = new Set([
  "inquiry.submit", "inquiry.submitting", "inquiry.successTitle", "inquiry.successMessage", "inquiry.errorMessage",
  "inquiry.email", "inquiry.phone", "inquiry.budgetRange", "works.inquiryLabel", "works.pricePrefix", "works.inquiryBtn",
]);
