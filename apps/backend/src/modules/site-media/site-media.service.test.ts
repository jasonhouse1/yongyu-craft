import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { AssetBytes, AssetSource } from "./asset-source";
import { AssetSourceError } from "./asset-source";
import { approvalMessage, loadApprovalKeyState, type Approval } from "./hero-approval";
import { HERO_CONTRACT_VERSION, type HeroMetadata } from "./hero-slot.contract";
import { createSiteMediaService, SiteMediaError, type TrustedIdentity } from "./site-media.service";
import { MemoryStore } from "./testing/memory-store";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const approvalKey = loadApprovalKeyState(publicKey.export({ type: "spki", format: "pem" }).toString());
const NOW = new Date("2026-12-10T08:00:00Z");
const KEY_A = "11111111-1111-4111-8111-111111111111.webp";
const KEY_B = "22222222-2222-4222-8222-222222222222.webp";

/** 測試替身：素材來源。可在測試中改寫檔案內容模擬「素材被換掉」。 */
class FakeAssets implements AssetSource {
  files = new Map<string, AssetBytes>([
    [KEY_A, { width: 1000, height: 1000, hasAlpha: true, format: "lossless", fileHash: "a".repeat(64), byteSize: 1234, mimeType: "image/webp" }],
    [KEY_B, { width: 1600, height: 1000, hasAlpha: true, format: "lossless", fileHash: "b".repeat(64), byteSize: 2345, mimeType: "image/webp" }],
  ]);
  async load(key: string) {
    const f = this.files.get(key);
    if (!f) throw new AssetSourceError("HERO_ASSET_FETCH_FAILED", "missing");
    return { ...f };
  }
}

const metaA: HeroMetadata = {
  cx: 0.5, cy: 0.5, span: 0.4, aspect: 1, stone: { x: 0.5, y: 0.296 },
  bbox: { left: 0.3, top: 0.268, right: 0.7, bottom: 0.7 }, effects: { sweep: true, glint: true },
};
const metaB: HeroMetadata = {
  cx: 0.35, cy: 0.38, span: 0.2, aspect: 0.625, stone: { x: 0.35, y: 0.2168 },
  bbox: { left: 0.25, top: 0.1944, right: 0.45, bottom: 0.54 }, effects: { sweep: true, glint: true },
};
const publisher: TrustedIdentity = { id: "user:director-delegate", canPublishHero: true, canVerifyAsset: true };

function approve(action: "publish" | "rollback", targetVersionId: string, contentHash: string, nonce = randomBytes(12).toString("hex")): Approval {
  const u = {
    action, slotKey: "hero.ring", targetVersionId, contentHash, nonce,
    issuedAt: "2026-12-10T07:00:00.000Z", expiresAt: "2026-12-11T07:00:00.000Z",
    decisionRef: "WO-HERO-SLOT-01/G4", approver: "yy-engineering-director",
  };
  return { ...u, signature: sign(null, Buffer.from(approvalMessage(u)), privateKey).toString("base64") };
}

async function rejects(p: Promise<unknown>, status: number, code: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof SiteMediaError && e.status === status && e.code === code);
}

let store: MemoryStore;
let assets: FakeAssets;
let svc: ReturnType<typeof createSiteMediaService>;

beforeEach(() => {
  store = new MemoryStore();
  assets = new FakeAssets();
  svc = createSiteMediaService({ store, assets, approvalKey, readsEnabled: true, writesEnabled: true, now: () => NOW });
});

/** 登錄＋核實＋存草稿＋送審，回傳送審版本。 */
async function prepare(key = KEY_A, meta = metaA, alt = "18K 金單顆鑽戒") {
  const asset = await svc.registerAsset("admin-key:req1", key);
  await svc.setProvenance(publisher, asset.id, { status: "verified", ref: "攝影工單 P-001" });
  const lock0 = (await svc.readSlot()).slot!.lockVersion;
  const { version, lockVersion } = await svc.saveDraft("admin-key:req3", {
    lockVersion: lock0, draft: { contractVersion: HERO_CONTRACT_VERSION, assetId: asset.id, alt, metadata: meta },
  });
  const sub = await svc.submit("admin-key:req4", { lockVersion, versionId: version.id });
  return { asset, version, ...sub };
}

describe("開關（預設關閉）", () => {
  it("寫入未啟用時所有寫入 503", async () => {
    const off = createSiteMediaService({ store, assets, approvalKey, readsEnabled: true, writesEnabled: false, now: () => NOW });
    await rejects(off.registerAsset("a", KEY_A), 503, "HERO_WRITES_DISABLED");
    await rejects(off.saveDraft("a", { lockVersion: 0, draft: {} }), 503, "HERO_WRITES_DISABLED");
    await rejects(off.submit("a", { lockVersion: 0, versionId: "x" }), 503, "HERO_WRITES_DISABLED");
    await rejects(off.publish(publisher, { lockVersion: 0, approval: {} }), 503, "HERO_WRITES_DISABLED");
    await rejects(off.rollback(publisher, { lockVersion: 0, sourceVersionId: "x", approval: {} }), 503, "HERO_WRITES_DISABLED");
  });
  it("沒有可信個人身分時核實／發布／回退 503（正式環境現況）", async () => {
    const { versionId, contentHash, lockVersion } = await prepare();
    await rejects(svc.publish(null, { lockVersion, approval: approve("publish", versionId, contentHash) }), 503, "HERO_IDENTITY_UNAVAILABLE");
    await rejects(svc.rollback(null, { lockVersion, sourceVersionId: versionId, approval: {} }), 503, "HERO_IDENTITY_UNAVAILABLE");
    await rejects(svc.setProvenance(null, "any", { status: "verified", ref: "x" }), 503, "HERO_IDENTITY_UNAVAILABLE");
  });
  it("身分沒有發布權限 403", async () => {
    const { versionId, contentHash, lockVersion } = await prepare();
    await rejects(svc.publish({ id: "u", canPublishHero: false, canVerifyAsset: false }, { lockVersion, approval: approve("publish", versionId, contentHash) }), 403, "HERO_FORBIDDEN");
  });
  it("核定公鑰未設定 503", async () => {
    const nokey = createSiteMediaService({ store, assets, approvalKey: loadApprovalKeyState(undefined), readsEnabled: true, writesEnabled: true, now: () => NOW });
    await rejects(nokey.publish(publisher, { lockVersion: 0, approval: {} }), 503, "HERO_APPROVAL_NOT_CONFIGURED");
  });
});

describe("完整流程與草稿隔離", () => {
  it("登錄→核實→草稿→送審→發布；公開端只看得到已發布版本", async () => {
    expect(await svc.readPublic()).toBeNull();
    const { versionId, contentHash, lockVersion } = await prepare();
    expect(await svc.readPublic()).toBeNull(); // 送審中仍不公開
    await svc.publish(publisher, { lockVersion, approval: approve("publish", versionId, contentHash) });
    const pub = await svc.readPublic();
    expect(pub).toMatchObject({ src: `/media/${KEY_A}`, alt: "18K 金單顆鑽戒", revision: 1 });

    // 新草稿不影響公開版本
    const assetB = await svc.registerAsset("a", KEY_B);
    await svc.setProvenance(publisher, assetB.id, { status: "verified", ref: "P-002" });
    const lock = (await svc.readSlot()).slot!.lockVersion;
    await svc.saveDraft("a", { lockVersion: lock, draft: { contractVersion: HERO_CONTRACT_VERSION, assetId: assetB.id, alt: "新草稿", metadata: metaB } });
    expect((await svc.readPublic())!.alt).toBe("18K 金單顆鑽戒");
  });

  it("來源未核實不能送審", async () => {
    const asset = await svc.registerAsset("a", KEY_A);
    const { version, lockVersion } = await svc.saveDraft("a", { lockVersion: 0 + (await svc.readSlot()).slot!.lockVersion, draft: { contractVersion: HERO_CONTRACT_VERSION, assetId: asset.id, alt: "x", metadata: metaA } });
    await rejects(svc.submit("a", { lockVersion, versionId: version.id }), 422, "HERO_ASSET_NOT_VERIFIED");
  });

  it("草稿違反契約回 400 並附錯誤碼", async () => {
    const asset = await svc.registerAsset("a", KEY_A);
    const lock = (await svc.readSlot()).slot!.lockVersion;
    await expect(svc.saveDraft("a", { lockVersion: lock, draft: { contractVersion: HERO_CONTRACT_VERSION, assetId: asset.id, alt: "x", metadata: { ...metaA, span: 0.3 } } }))
      .rejects.toSatisfy((e: unknown) => e instanceof SiteMediaError && e.status === 400 && JSON.stringify(e.details).includes("HERO_SLOT_SPAN_BBOX_MISMATCH"));
  });

  it("重複登錄同一檔案 409", async () => {
    await svc.registerAsset("a", KEY_A);
    await rejects(svc.registerAsset("a", KEY_A), 409, "HERO_ASSET_ALREADY_REGISTERED");
  });

  it("檔名不合規 400（不送出任何請求）", async () => {
    const bad = createSiteMediaService({ store, assets: { load: async () => { throw new AssetSourceError("HERO_ASSET_KEY_INVALID", "x"); } }, approvalKey, readsEnabled: true, writesEnabled: true });
    await rejects(bad.registerAsset("a", "../etc/passwd"), 400, "HERO_ASSET_KEY_INVALID");
  });
});

describe("併發與交易", () => {
  it("同一 lockVersion 同時存草稿：只有一個成功，另一個 409", async () => {
    const asset = await svc.registerAsset("a", KEY_A);
    const lock = (await svc.readSlot()).slot!.lockVersion;
    const draft = { contractVersion: HERO_CONTRACT_VERSION, assetId: asset.id, alt: "x", metadata: metaA };
    const results = await Promise.allSettled([svc.saveDraft("a", { lockVersion: lock, draft }), svc.saveDraft("b", { lockVersion: lock, draft })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toMatchObject({ status: 409, code: "HERO_SLOT_VERSION_CONFLICT" });
  });

  it("同一份核定同時發布兩次：只有一次成功", async () => {
    const { versionId, contentHash, lockVersion } = await prepare();
    const a = approve("publish", versionId, contentHash);
    const results = await Promise.allSettled([
      svc.publish(publisher, { lockVersion, approval: a }),
      svc.publish(publisher, { lockVersion, approval: a }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(store.state.approvals.size).toBe(1);
  });

  it("核定重播（不同版本、同 nonce）被拒絕", async () => {
    const first = await prepare();
    const a = approve("publish", first.versionId, first.contentHash, "fixednonce000000000001");
    const r = await svc.publish(publisher, { lockVersion: first.lockVersion, approval: a });
    const second = await prepare(KEY_B, metaB, "第二版");
    void r;
    const replay = approve("publish", second.versionId, second.contentHash, "fixednonce000000000001");
    await rejects(svc.publish(publisher, { lockVersion: second.lockVersion, approval: replay }), 403, "HERO_APPROVAL_REPLAYED");
  });

  it("交易中途失敗全部回滾：核定未被消耗、指標未變，可用同一核定重試", async () => {
    const { versionId, contentHash, lockVersion } = await prepare();
    const a = approve("publish", versionId, contentHash);
    store.failOn = "insertAudit";
    await expect(svc.publish(publisher, { lockVersion, approval: a })).rejects.toThrow(/injected/);
    expect(store.state.approvals.size).toBe(0);
    expect(store.state.slots.get("hero.ring")!.publishedVersionId).toBeNull();
    expect(store.state.versions.get(versionId)!.status).toBe("submitted");
    store.failOn = null;
    await svc.publish(publisher, { lockVersion, approval: a });
    expect((await svc.readPublic())!.revision).toBe(1);
  });
});

describe("發布前重驗", () => {
  it("素材檔在發布前被換掉 → 422，核定不消耗", async () => {
    const { versionId, contentHash, lockVersion } = await prepare();
    assets.files.get(KEY_A)!.fileHash = "f".repeat(64);
    await rejects(svc.publish(publisher, { lockVersion, approval: approve("publish", versionId, contentHash) }), 422, "HERO_ASSET_CHANGED");
    expect(store.state.approvals.size).toBe(0);
  });
  it("核定雜湊與版本內容不符 → STALE", async () => {
    const { versionId, lockVersion } = await prepare();
    await rejects(svc.publish(publisher, { lockVersion, approval: approve("publish", versionId, "0".repeat(64)) }), 403, "HERO_APPROVAL_STALE_CONTENT");
  });
  it("發布後來源被撤銷核實，無法再用於回退", async () => {
    const v1 = await prepare();
    await svc.publish(publisher, { lockVersion: v1.lockVersion, approval: approve("publish", v1.versionId, v1.contentHash) });
    const v2 = await prepare(KEY_B, metaB, "第二版");
    const r2 = await svc.publish(publisher, { lockVersion: v2.lockVersion, approval: approve("publish", v2.versionId, v2.contentHash) });
    await svc.setProvenance(publisher, v1.asset.id, { status: "rejected", ref: "來源有疑慮" });
    const lock = (await svc.readSlot()).slot!.lockVersion;
    void r2;
    await rejects(svc.rollback(publisher, { lockVersion: lock, sourceVersionId: v1.versionId, approval: approve("rollback", v1.versionId, v1.contentHash) }), 422, "HERO_ASSET_NOT_VERIFIED");
  });
});

describe("回退", () => {
  it("回退＝以來源內容建立新 revision；來源維持 superseded", async () => {
    const v1 = await prepare();
    await svc.publish(publisher, { lockVersion: v1.lockVersion, approval: approve("publish", v1.versionId, v1.contentHash) });
    const v2 = await prepare(KEY_B, metaB, "第二版");
    const p2 = await svc.publish(publisher, { lockVersion: v2.lockVersion, approval: approve("publish", v2.versionId, v2.contentHash) });
    const r = await svc.rollback(publisher, { lockVersion: p2.lockVersion, sourceVersionId: v1.versionId, approval: approve("rollback", v1.versionId, v1.contentHash) });
    const pub = await svc.readPublic();
    expect(pub).toMatchObject({ alt: "18K 金單顆鑽戒", revision: 3 });
    expect(r.versionId).not.toBe(v1.versionId);
    expect(store.state.versions.get(v1.versionId)!.status).toBe("superseded");
    expect(store.state.versions.get(v2.versionId)!.status).toBe("superseded");
    expect(store.state.versions.get(r.versionId)!.contentHash).toBe(v1.contentHash);
  });

  it("從未發布過（submitted 直接轉 superseded）的版本不能當回退來源", async () => {
    const v1 = await prepare();
    store.state.versions.get(v1.versionId)!.status = "superseded"; // 模擬未經發布即被取代
    await rejects(
      svc.rollback(publisher, { lockVersion: v1.lockVersion, sourceVersionId: v1.versionId, approval: approve("rollback", v1.versionId, v1.contentHash) }),
      422, "HERO_ROLLBACK_SOURCE_INVALID",
    );
  });

  it("發布核定不能拿來回退", async () => {
    const v1 = await prepare();
    await svc.publish(publisher, { lockVersion: v1.lockVersion, approval: approve("publish", v1.versionId, v1.contentHash) });
    const v2 = await prepare(KEY_B, metaB, "第二版");
    const p2 = await svc.publish(publisher, { lockVersion: v2.lockVersion, approval: approve("publish", v2.versionId, v2.contentHash) });
    await rejects(
      svc.rollback(publisher, { lockVersion: p2.lockVersion, sourceVersionId: v1.versionId, approval: approve("publish", v1.versionId, v1.contentHash) }),
      403, "HERO_APPROVAL_TARGET_MISMATCH",
    );
  });

  it("目前已發布的版本不能當回退來源", async () => {
    const v1 = await prepare();
    const p = await svc.publish(publisher, { lockVersion: v1.lockVersion, approval: approve("publish", v1.versionId, v1.contentHash) });
    await rejects(
      svc.rollback(publisher, { lockVersion: p.lockVersion, sourceVersionId: v1.versionId, approval: approve("rollback", v1.versionId, v1.contentHash) }),
      422, "HERO_ROLLBACK_SOURCE_INVALID",
    );
  });
});

describe("公開讀取容錯", () => {
  it("資料層失敗時回 null（前台回退預設素材）", async () => {
    store.readPublished = async () => { throw new Error("relation does not exist"); };
    expect(await svc.readPublic()).toBeNull();
  });
});

describe("G2-R1 修正", () => {
  const live = async () => {
    const v1 = await prepare();
    const p = await svc.publish(publisher, { lockVersion: v1.lockVersion, approval: approve("publish", v1.versionId, v1.contentHash) });
    return { ...v1, lockVersion: p.lockVersion };
  };

  it("F02：使用中的已發布素材不能直接否決（409），也不改變公開內容", async () => {
    const v1 = await live();
    await rejects(svc.setProvenance(publisher, v1.asset.id, { status: "rejected", ref: "疑慮" }), 409, "HERO_ASSET_IN_USE");
    expect(store.state.assets.get(v1.asset.id)!.provenance).toBe("verified");
    expect((await svc.readPublic())?.revision).toBe(1);
  });

  it("F02：核實與發布同時進行時依版位鎖序列化（不會交錯）", async () => {
    const v1 = await prepare();
    const order: string[] = [];
    const orig = store.transaction.bind(store);
    store.transaction = (fn) => orig(async (tx) => { order.push("start"); try { return await fn(tx); } finally { order.push("end"); } });
    await Promise.allSettled([
      svc.publish(publisher, { lockVersion: v1.lockVersion, approval: approve("publish", v1.versionId, v1.contentHash) }),
      svc.setProvenance(publisher, v1.asset.id, { status: "rejected", ref: "x" }),
    ]);
    expect(order).toEqual(["start", "end", "start", "end"]);
    // 無論誰先，結果都不會是「公開指向已否決素材」
    const pub = await svc.readPublic();
    if (pub) expect(store.state.assets.get(v1.asset.id)!.provenance).toBe("verified");
  });

  it("F03：直接寫入偽造的 published 稽核，無法讓未發布版本成為回退來源", async () => {
    const v1 = await prepare();
    store.state.versions.get(v1.versionId)!.status = "superseded";
    store.forgeAudit({ slotKey: "hero.ring", action: "published", actor: "attacker", toVersionId: v1.versionId, approvalId: null });
    await rejects(
      svc.rollback(publisher, { lockVersion: v1.lockVersion, sourceVersionId: v1.versionId, approval: approve("rollback", v1.versionId, v1.contentHash) }),
      422, "HERO_ROLLBACK_SOURCE_INVALID",
    );
  });

  it("F03：偽造稽核＋偽造核定紀錄（簽章不對）也無法通過", async () => {
    const v1 = await prepare();
    store.state.versions.get(v1.versionId)!.status = "superseded";
    const fake = approve("publish", v1.versionId, v1.contentHash);
    const id = "appr_forged";
    store.state.approvals.set("forgednonce0000000001", {
      ...fake, nonce: "forgednonce0000000001", issuedAt: new Date(fake.issuedAt), expiresAt: new Date(fake.expiresAt),
      signature: Buffer.alloc(64, 7).toString("base64"), id,
    });
    store.forgeAudit({ slotKey: "hero.ring", action: "published", actor: "attacker", toVersionId: v1.versionId, approvalId: id });
    await rejects(
      svc.rollback(publisher, { lockVersion: v1.lockVersion, sourceVersionId: v1.versionId, approval: approve("rollback", v1.versionId, v1.contentHash) }),
      422, "HERO_ROLLBACK_SOURCE_INVALID",
    );
  });

  it("F04：發布後素材被（繞過服務）改為 rejected → 公開讀取回 null 並記錄", async () => {
    const logs: string[] = [];
    svc = createSiteMediaService({ store, assets, approvalKey, readsEnabled: true, writesEnabled: true, now: () => NOW, log: (e, d) => logs.push(`${e}:${d.code}`) });
    const v1 = await live();
    store.state.assets.get(v1.asset.id)!.provenance = "rejected";
    expect(await svc.readPublic()).toBeNull();
    expect(logs).toContain("public_read_rejected:HERO_ASSET_NOT_VERIFIED");
  });

  it("F04：版本內容被竄改 → 公開讀取回 null", async () => {
    const v1 = await live();
    store.state.versions.get(v1.versionId)!.alt = "被改過的替代文字";
    expect(await svc.readPublic()).toBeNull();
  });

  it("F04：公開輸出只有最小欄位", async () => {
    await live();
    const pub = (await svc.readPublic())!;
    expect(Object.keys(pub).sort()).toEqual(["alt", "metadata", "revision", "src"]);
    expect(Object.keys(pub.metadata).sort()).toEqual(["aspect", "bbox", "cx", "cy", "effects", "span", "stone"]);
  });

  it("F07：讀取未啟用時公開回 null 且完全不查資料層；後台讀取與所有寫入 503", async () => {
    let touched = 0;
    const spy = new Proxy(store, { get: (t, k) => { touched++; return Reflect.get(t, k); } });
    const off = createSiteMediaService({ store: spy, assets, approvalKey, readsEnabled: false, writesEnabled: true, now: () => NOW });
    expect(await off.readPublic()).toBeNull();
    await rejects(off.readSlot(), 503, "HERO_READS_DISABLED");
    await rejects(off.preview("x"), 503, "HERO_READS_DISABLED");
    await rejects(off.registerAsset("a", KEY_A), 503, "HERO_READS_DISABLED");
    expect(touched).toBe(0);
  });

  it("F07：資料層故障記錄去敏診斷（只有類別）", async () => {
    const logs: Record<string, string>[] = [];
    svc = createSiteMediaService({ store, assets, approvalKey, readsEnabled: true, writesEnabled: true, log: (_e, d) => logs.push(d) });
    store.readPublished = async () => { throw Object.assign(new Error("postgres://user:pw@host/db failed"), { code: "P2021" }); };
    expect(await svc.readPublic()).toBeNull();
    expect(logs).toEqual([{ kind: "P2021" }]);
  });

  it("F09：預覽只回必要欄位，不含 storageKey 以外的內部欄位", async () => {
    const v1 = await prepare();
    const p = await svc.preview(v1.versionId);
    expect(Object.keys(p).sort()).toEqual(["asset", "src", "version"]);
    expect(p.asset).not.toHaveProperty("fileHash");
    expect(p.asset).not.toHaveProperty("createdBy");
    expect(p.version).not.toHaveProperty("createdBy");
  });

  it("F11：素材尺寸或大小與登錄不同 → 422（即使雜湊相同）", async () => {
    const v1 = await prepare();
    assets.files.get(KEY_A)!.byteSize = 9999;
    await rejects(svc.publish(publisher, { lockVersion: v1.lockVersion, approval: approve("publish", v1.versionId, v1.contentHash) }), 422, "HERO_ASSET_CHANGED");
  });

  it("F13：核定無效時不抓檔", async () => {
    const v1 = await prepare();
    let fetched = 0;
    const orig = assets.load.bind(assets);
    assets.load = async (k) => { fetched++; return orig(k); };
    await rejects(svc.publish(publisher, { lockVersion: v1.lockVersion, approval: approve("publish", v1.versionId, "0".repeat(64)) }), 403, "HERO_APPROVAL_STALE_CONTENT");
    expect(fetched).toBe(0);
  });

  it("F03：回退後的複本也能再次被證明曾發布（rollback 核定）", async () => {
    const v1 = await live();
    const v2 = await prepare(KEY_B, metaB, "第二版");
    const p2 = await svc.publish(publisher, { lockVersion: v2.lockVersion, approval: approve("publish", v2.versionId, v2.contentHash) });
    const r = await svc.rollback(publisher, { lockVersion: p2.lockVersion, sourceVersionId: v1.versionId, approval: approve("rollback", v1.versionId, v1.contentHash) });
    const lock = (await svc.readSlot()).slot!.lockVersion;
    // 以 v2 為來源回退（v2 是 superseded 且有發布核定）
    await svc.rollback(publisher, { lockVersion: lock, sourceVersionId: v2.versionId, approval: approve("rollback", v2.versionId, v2.contentHash) });
    const lock2 = (await svc.readSlot()).slot!.lockVersion;
    // r.versionId（回退複本）現在是 superseded，有 rollback 核定證據 → 可再作來源
    await svc.rollback(publisher, { lockVersion: lock2, sourceVersionId: r.versionId, approval: approve("rollback", r.versionId, v1.contentHash) });
    expect((await svc.readPublic())!.alt).toBe("18K 金單顆鑽戒");
  });
});
