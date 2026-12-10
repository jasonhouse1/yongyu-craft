import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { AssetBytes, AssetSource } from "./asset-source";
import { AssetSourceError } from "./asset-source";
import { MediaBusyError } from "./gate";
import { approvalMessage, type Approval } from "./hero-approval";
import { HERO_CONTRACT_VERSION, type HeroMetadata } from "./hero-slot.contract";
import { createSiteMediaService, SiteMediaError, type TrustedIdentity } from "./site-media.service";
import { MemoryStore } from "./testing/memory-store";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const PEM = publicKey.export({ type: "spki", format: "pem" }).toString();
const KEY_ROW = { keyId: "key-1", publicKey: PEM, activatedAt: new Date("2026-01-01T00:00:00Z"), retiredAt: null, revokedAt: null };
const ENV = "ci";
const base = { environment: ENV, readsEnabled: true, writesEnabled: true };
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

/** 簽一份核定；世代預設取版位目前值（模擬總監看著最新狀態簽）。 */
function approve(
  action: "publish" | "rollback", targetVersionId: string, contentHash: string,
  nonce = randomBytes(12).toString("hex"), generation = store.state.slots.get("hero.ring")?.publishGeneration ?? 0,
): Approval {
  const u = {
    action, slotKey: "hero.ring", generation, environment: ENV, keyId: "key-1", targetVersionId, contentHash, nonce,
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
  store.state.environment = ENV;
  store.state.keys = [{ ...KEY_ROW }];
  store.clock = () => NOW;
  assets = new FakeAssets();
  svc = createSiteMediaService({ store, assets, ...base, now: () => NOW });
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
    const off = createSiteMediaService({ store, assets, environment: ENV, readsEnabled: true, writesEnabled: false, now: () => NOW });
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
    store.state.keys = [];
    await rejects(svc.publish(publisher, { lockVersion: 0, approval: {} }), 503, "HERO_APPROVAL_NOT_CONFIGURED");
    await rejects(svc.rollback(publisher, { lockVersion: 0, sourceVersionId: "x", approval: {} }), 503, "HERO_APPROVAL_NOT_CONFIGURED");
  });
  it("環境識別未設定 503", async () => {
    const noenv = createSiteMediaService({ store, assets, ...base, environment: null, now: () => NOW });
    await rejects(noenv.publish(publisher, { lockVersion: 0, approval: {} }), 503, "HERO_ENVIRONMENT_NOT_CONFIGURED");
  });
});

describe("完整流程與草稿隔離", () => {
  it("登錄→核實→草稿→送審→發布；公開端只看得到已發布版本", async () => {
    expect(await svc.readPublic()).toBeNull();
    const { versionId, contentHash, lockVersion } = await prepare();
    expect(await svc.readPublic()).toBeNull(); // 送審中仍不公開
    await svc.publish(publisher, { lockVersion, approval: approve("publish", versionId, contentHash) });
    const pub = await svc.readPublic();
    expect(pub).toMatchObject({ src: "/api/site-media/hero.ring/image?r=1", alt: "18K 金單顆鑽戒", revision: 1 });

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
    const bad = createSiteMediaService({ store, assets: { load: async () => { throw new AssetSourceError("HERO_ASSET_KEY_INVALID", "x"); } }, ...base });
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
    store.failOn = "publish";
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
    const id = store.forgeApproval({
      ...fake, nonce: "forgednonce0000000001", issuedAt: new Date(fake.issuedAt), expiresAt: new Date(fake.expiresAt),
      signature: Buffer.alloc(64, 7).toString("base64"),
    });
    store.forgeAudit({ slotKey: "hero.ring", action: "published", actor: "attacker", toVersionId: v1.versionId, approvalId: id });
    await rejects(
      svc.rollback(publisher, { lockVersion: v1.lockVersion, sourceVersionId: v1.versionId, approval: approve("rollback", v1.versionId, v1.contentHash) }),
      422, "HERO_ROLLBACK_SOURCE_INVALID",
    );
  });

  it("F04：發布後素材被（繞過服務）改為 rejected → 公開讀取回 null 並記錄", async () => {
    const logs: string[] = [];
    svc = createSiteMediaService({ store, assets, ...base, now: () => NOW, log: (e, d) => logs.push(`${e}:${d.code}`) });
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
    const off = createSiteMediaService({ store: spy, assets, environment: ENV, readsEnabled: false, writesEnabled: true, now: () => NOW });
    expect(await off.readPublic()).toBeNull();
    await rejects(off.readSlot(), 503, "HERO_READS_DISABLED");
    await rejects(off.preview("x"), 503, "HERO_READS_DISABLED");
    await rejects(off.registerAsset("a", KEY_A), 503, "HERO_READS_DISABLED");
    expect(touched).toBe(0);
  });

  it("F07：資料層故障記錄去敏診斷（只有類別）", async () => {
    const logs: Record<string, string>[] = [];
    svc = createSiteMediaService({ store, assets, ...base, log: (_e, d) => logs.push(d) });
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

describe("G2-R2 修正", () => {
  const live = async () => {
    const v1 = await prepare();
    const p = await svc.publish(publisher, { lockVersion: v1.lockVersion, approval: approve("publish", v1.versionId, v1.contentHash) });
    return { ...v1, lockVersion: p.lockVersion };
  };

  it("R2-04：版位已再發布過 → 舊世代簽的核定失效（即使 lockVersion 最新）", async () => {
    await live();
    const v2 = await prepare(KEY_B, metaB, "第二版");
    const stale = approve("publish", v2.versionId, v2.contentHash, undefined, 0);
    await rejects(svc.publish(publisher, { lockVersion: v2.lockVersion, approval: stale }), 403, "HERO_APPROVAL_STALE_GENERATION");
    expect(store.state.approvals.size).toBe(1);
  });

  it("R2-04：新送審取代舊候選，舊送審版本不能再發布", async () => {
    const v1 = await prepare();
    const v2 = await prepare(KEY_B, metaB, "第二版");
    expect(store.state.versions.get(v1.versionId)!.status).toBe("superseded");
    expect(store.state.versions.get(v2.versionId)!.status).toBe("submitted");
    await rejects(svc.publish(publisher, { lockVersion: v2.lockVersion, approval: approve("publish", v1.versionId, v1.contentHash) }), 422, "HERO_PUBLISH_TARGET_INVALID");
  });

  it("R2-04：緊急撤下——不需替代素材與核定；公開回 null、世代 +1、舊核定失效", async () => {
    const v1 = await live();
    await rejects(svc.takedown(null, { lockVersion: v1.lockVersion, reason: "錯圖" }), 503, "HERO_IDENTITY_UNAVAILABLE");
    await rejects(svc.takedown(publisher, { lockVersion: v1.lockVersion, reason: " " }), 400, "HERO_TAKEDOWN_REASON_REQUIRED");
    await rejects(svc.takedown(publisher, { lockVersion: v1.lockVersion - 1, reason: "錯圖" }), 409, "HERO_SLOT_VERSION_CONFLICT");
    const r = await svc.takedown(publisher, { lockVersion: v1.lockVersion, reason: "錯圖緊急撤下" });
    expect(r.publishGeneration).toBe(2);
    expect(await svc.readPublic()).toBeNull();
    expect(store.state.audit[store.state.audit.length - 1]).toMatchObject({ action: "taken_down", actor: publisher.id, fromVersionId: v1.versionId, reason: "錯圖緊急撤下" });
    await rejects(svc.takedown(publisher, { lockVersion: r.lockVersion, reason: "再撤" }), 422, "HERO_NOTHING_PUBLISHED");
    // 撤下後要重新上架，必須拿新世代的回退核定
    const old = approve("rollback", v1.versionId, v1.contentHash, undefined, 1);
    await rejects(svc.rollback(publisher, { lockVersion: r.lockVersion, sourceVersionId: v1.versionId, approval: old }), 403, "HERO_APPROVAL_STALE_GENERATION");
    await svc.rollback(publisher, { lockVersion: r.lockVersion, sourceVersionId: v1.versionId, approval: approve("rollback", v1.versionId, v1.contentHash) });
    expect((await svc.readPublic())?.alt).toBe("18K 金單顆鑽戒");
  });

  it("R2-02：合法簽章被錯誤引用（同內容雜湊的未發布版本＋偽造回退事件）→ 不能當回退來源", async () => {
    const v1 = await live();
    const v2 = await prepare(KEY_B, metaB, "第二版");
    const p2 = await svc.publish(publisher, { lockVersion: v2.lockVersion, approval: approve("publish", v2.versionId, v2.contentHash) });
    await svc.rollback(publisher, { lockVersion: p2.lockVersion, sourceVersionId: v1.versionId, approval: approve("rollback", v1.versionId, v1.contentHash) });
    // 同內容的新送審（內容雜湊與 v1 相同），再被下一版送審取代 → 從未發布
    const submitWith = async (assetId: string, metadata: HeroMetadata, alt: string) => {
      const lock0 = (await svc.readSlot()).slot!.lockVersion;
      const { version, lockVersion } = await svc.saveDraft("a", { lockVersion: lock0, draft: { contractVersion: HERO_CONTRACT_VERSION, assetId, alt, metadata } });
      return svc.submit("a", { lockVersion, versionId: version.id });
    };
    const twin = await submitWith(v1.asset.id, metaA, "18K 金單顆鑽戒");
    expect(twin.contentHash).toBe(v1.contentHash);
    await submitWith(v2.asset.id, metaB, "第四版");
    const legit = [...store.state.audit].reverse().find((a) => a.action === "rolled_back")!;
    store.forgeAudit({ slotKey: "hero.ring", action: "rolled_back", actor: "attacker", toVersionId: twin.versionId, sourceVersionId: v1.versionId, approvalId: legit.approvalId });
    const lock = (await svc.readSlot()).slot!.lockVersion;
    await rejects(
      svc.rollback(publisher, { lockVersion: lock, sourceVersionId: twin.versionId, approval: approve("rollback", twin.versionId, twin.contentHash) }),
      422, "HERO_ROLLBACK_SOURCE_INVALID",
    );
  });

  it("R2-02：公開讀取重驗發布事件——繞過權限直接改發布指標（無核定事件）→ null", async () => {
    const logs: string[] = [];
    svc = createSiteMediaService({ store, assets, ...base, now: () => NOW, log: (e, d) => logs.push(`${e}:${d.code}`) });
    const v1 = await prepare();
    store.state.versions.get(v1.versionId)!.status = "published";
    store.state.slots.get("hero.ring")!.publishedVersionId = v1.versionId;
    expect(await svc.readPublic()).toBeNull();
    expect(logs).toContain("public_read_rejected:HERO_PUBLISH_UNPROVEN");
  });

  it("R2-02：鑰匙撤銷（外洩）後，以它簽的發布不再公開；退役則照常", async () => {
    await live();
    store.state.keys[0].retiredAt = new Date("2026-12-10T07:59:00Z");
    expect(await svc.readPublic()).not.toBeNull();
    store.state.keys[0].revokedAt = new Date("2026-12-10T07:59:30Z");
    expect(await svc.readPublic()).toBeNull();
  });

  it("R2-02：退役鑰匙不能簽新核定", async () => {
    const v1 = await prepare();
    store.state.keys[0].retiredAt = new Date("2026-12-10T07:59:00Z");
    await rejects(svc.publish(publisher, { lockVersion: v1.lockVersion, approval: approve("publish", v1.versionId, v1.contentHash) }), 403, "HERO_APPROVAL_KEY_UNKNOWN");
  });

  it("R2-01：服務層檢查通過但資料庫入口拒絕（例如 DB 環境設定不同）→ 403，整筆回滾", async () => {
    const v1 = await prepare();
    store.state.environment = "staging";
    await rejects(svc.publish(publisher, { lockVersion: v1.lockVersion, approval: approve("publish", v1.versionId, v1.contentHash) }), 403, "HERO_APPROVAL_REJECTED");
    expect(store.state.approvals.size).toBe(0);
    expect(store.state.slots.get("hero.ring")!.publishedVersionId).toBeNull();
  });

  it("R2-01：一般交易 API 不能改發布指標或寫發布類稽核", async () => {
    await expect(store.transaction(async (tx) => tx.updateSlot("hero.ring", { publishedVersionId: "x" } as never))).rejects.toThrow(/slot missing|permission/);
    await prepare();
    await expect(store.transaction(async (tx) => tx.updateSlot("hero.ring", { publishedVersionId: "x" } as never))).rejects.toThrow(/permission/);
    await expect(store.transaction(async (tx) => tx.insertAudit({ slotKey: "hero.ring", action: "published" as never, actor: "x" }))).rejects.toThrow(/publish entry/);
  });

  it("R2-05：公開讀取的驗證階段拋錯也回 null（不只資料庫查詢）", async () => {
    await live();
    store.approvalKeys = async () => { throw new Error("boom"); };
    expect(await svc.readPublic()).toBeNull();
  });
});

describe("G2-R2 R2-C 私有素材庫（A+）", () => {
  const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  /** 記憶體私有庫；sanitize 預設原樣（sharp 本身另由 private-media.test 驗）。 */
  function withMedia(sanitize: (b: Uint8Array) => Promise<Uint8Array> = async (b) => b) {
    const files = new Map<string, Uint8Array>();
    const media = {
      store: {
        put: async (b: Uint8Array) => { const k = `${sha(b)}.webp`; files.set(k, b); return k; },
        get: async (k: string) => files.get(k) ?? null,
      },
      sanitize,
    };
    svc = createSiteMediaService({ store, assets, ...base, media, now: () => NOW });
    return { files, media };
  }
  /** 準備一份「上傳 bytes」，並讓素材來源認得它（尺寸符合契約）。 */
  function upload(seed: number) {
    const bytes = new Uint8Array(randomBytes(1000 + seed));
    const key = `${sha(bytes)}.webp`;
    assets.files.set(key, { width: 1000, height: 1000, hasAlpha: true, format: "lossless", fileHash: sha(bytes), byteSize: bytes.length, mimeType: "image/webp" });
    return { bytes, key };
  }
  async function publishUploaded(bytes: Uint8Array) {
    const asset = await svc.uploadAsset("admin-key:u", bytes);
    await svc.setProvenance(publisher, asset.id, { status: "verified", ref: "攝影工單 P-9" });
    const lock0 = (await svc.readSlot()).slot!.lockVersion;
    const { version, lockVersion } = await svc.saveDraft("a", { lockVersion: lock0, draft: { contractVersion: HERO_CONTRACT_VERSION, assetId: asset.id, alt: "鑽戒", metadata: metaA } });
    const sub = await svc.submit("a", { lockVersion, versionId: version.id });
    await svc.publish(publisher, { lockVersion: sub.lockVersion, approval: approve("publish", sub.versionId, sub.contentHash) });
    return asset;
  }

  it("上傳：未設定私有庫 503；寫入關閉 503；空檔 400；處理忙碌 503；非 WebP 422", async () => {
    await rejects(svc.uploadAsset("a", new Uint8Array(4)), 503, "HERO_ASSET_SOURCE_NOT_CONFIGURED");
    const off = createSiteMediaService({ store, assets, environment: ENV, readsEnabled: true, writesEnabled: false, media: withMedia().media });
    await rejects(off.uploadAsset("a", new Uint8Array(4)), 503, "HERO_WRITES_DISABLED");
    withMedia();
    await rejects(svc.uploadAsset("a", null), 400, "HERO_UPLOAD_EMPTY");
    withMedia(async () => { throw new MediaBusyError(); });
    await rejects(svc.uploadAsset("a", new Uint8Array(4)), 503, "HERO_MEDIA_BUSY");
    withMedia(async () => { throw new AssetSourceError("HERO_ASSET_NOT_WEBP", "動畫"); });
    await rejects(svc.uploadAsset("a", new Uint8Array(4)), 422, "HERO_ASSET_NOT_WEBP");
  });

  it("上傳成功：存入私有庫（內容定址）、登錄為 unverified；同 bytes 再上傳 409", async () => {
    const { files } = withMedia();
    const { bytes, key } = upload(1);
    const asset = await svc.uploadAsset("admin-key:u", bytes);
    expect(asset).toMatchObject({ storageKey: key, provenance: "unverified", fileHash: sha(bytes) });
    expect(files.has(key)).toBe(true);
    await rejects(svc.uploadAsset("admin-key:u", bytes), 409, "HERO_ASSET_ALREADY_REGISTERED");
  });

  it("公開圖片只回已發布且可證明的素材；未核實／草稿素材無法經公開端點取得", async () => {
    withMedia();
    const pending = upload(2);
    await svc.uploadAsset("admin-key:u", pending.bytes);
    expect(await svc.readPublicImage((await svc.readPublic())?.revision ?? 1)).toBeNull(); // 尚無發布：私有庫裡的未核實素材拿不到
    const live = upload(3);
    await publishUploaded(live.bytes);
    expect(Buffer.from((await svc.readPublicImage((await svc.readPublic())?.revision ?? 1))!)).toEqual(Buffer.from(live.bytes));
    expect((await svc.readPublic())!.src).toBe("/api/site-media/hero.ring/image?r=1");
  });

  it("公開圖片：私有庫 bytes 與登錄不符、讀取未啟用、發布被撤下 → null", async () => {
    const { files } = withMedia();
    const live = upload(4);
    const asset = await publishUploaded(live.bytes);
    files.set(asset.storageKey, new Uint8Array(5));
    expect(await svc.readPublicImage((await svc.readPublic())?.revision ?? 1)).toBeNull();
    files.set(asset.storageKey, live.bytes);
    const off = createSiteMediaService({ store, assets, environment: ENV, readsEnabled: false, writesEnabled: true, media: { store: { put: async () => "", get: async () => live.bytes }, sanitize: async (b) => b } });
    expect(await off.readPublicImage(1)).toBeNull();
    const lock = (await svc.readSlot()).slot!.lockVersion;
    await svc.takedown(publisher, { lockVersion: lock, reason: "撤下" });
    expect(await svc.readPublicImage((await svc.readPublic())?.revision ?? 1)).toBeNull();
  });

  it("授權預覽內容需個人身分（目前不存在 → 503）；有核實權限才可讀", async () => {
    withMedia();
    const { bytes } = upload(5);
    const asset = await svc.uploadAsset("admin-key:u", bytes);
    await rejects(svc.readAssetContent(null, asset.id), 503, "HERO_IDENTITY_UNAVAILABLE");
    await rejects(svc.readAssetContent({ id: "u", canPublishHero: false, canVerifyAsset: false }, asset.id), 403, "HERO_FORBIDDEN");
    expect(Buffer.from(await svc.readAssetContent(publisher, asset.id))).toEqual(Buffer.from(bytes));
    await rejects(svc.readAssetContent(publisher, "nope"), 404, "HERO_ASSET_MISSING");
  });

  it("預覽 DTO 的 src 不暴露公開 /media/ 路徑", async () => {
    const v1 = await prepare();
    const p = await svc.preview(v1.versionId);
    expect(p.src).toBe(`/api/admin/site-media/assets/${v1.asset.id}/content`);
    expect(p.src).not.toContain("/media/");
  });

  it("G2-R3 PG-08：圖片必須指定與當下發布相符的 revision；換版後舊 revision 拿不到新圖", async () => {
    withMedia();
    const first = upload(6);
    await publishUploaded(first.bytes);
    const r1 = (await svc.readPublic())!.revision;
    expect(await svc.readPublicImage(null)).toBeNull();
    expect(await svc.readPublicImage(0)).toBeNull();
    expect(Buffer.from((await svc.readPublicImage(r1))!)).toEqual(Buffer.from(first.bytes));
    const second = upload(7);
    await publishUploaded(second.bytes);
    const r2 = (await svc.readPublic())!.revision;
    expect(r2).not.toBe(r1);
    expect(await svc.readPublicImage(r1)).toBeNull(); // 舊 metadata 的請求不會拿到新圖
    expect(Buffer.from((await svc.readPublicImage(r2))!)).toEqual(Buffer.from(second.bytes));
  });
});
