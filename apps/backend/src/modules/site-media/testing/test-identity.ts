/**
 * WO-HERO-SLOT-01 · G2-R4 R4-E：C 段隔離測試身分（只供測試與本機 dev 啟動器）。
 * 規則：正式組裝（server.ts → createDefaultSiteMediaRouters）的匯入圖中不得出現 testing/，
 * 由 production-assembly.test.ts 守門。身分 id 帶 "user:test-" 前綴，稽核一眼可辨。
 */
import type { IdentityResolver, TrustedIdentity } from "../site-media.service";

export const TEST_EDITOR: TrustedIdentity = { id: "user:test-editor", canPublishHero: false, canVerifyAsset: true };
export const TEST_PUBLISHER: TrustedIdentity = { id: "user:test-publisher", canPublishHero: true, canVerifyAsset: true };

/** 依請求標頭 x-test-identity（editor|publisher）回傳測試身分；其他一律 null。 */
export const testIdentityResolver: IdentityResolver = async (req) => {
  const h = (req as { headers?: Record<string, unknown> })?.headers?.["x-test-identity"];
  if (h === "editor") return TEST_EDITOR;
  if (h === "publisher") return TEST_PUBLISHER;
  return null;
};
