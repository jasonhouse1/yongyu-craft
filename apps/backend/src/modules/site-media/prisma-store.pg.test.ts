/**
 * WO-HERO-SLOT-01 · G2-R3 PG-04／PG-08：實際 Prisma adapter（@prisma/adapter-pg）連真 PostgreSQL 的完整流程。
 * 只在 CI 拋棄式 PostgreSQL 執行（須先跑 r4-check.mjs 與 r4-pg-acceptance.mjs）；本機沒有設定環境變數時整組略過。
 * - R4_APP_DATABASE_URL：yy_app 登入連線（服務全部經它執行，等同正式執行期角色）
 * - R4_ADMIN_DATABASE_URL：只用來以 yy_owner 身分登錄測試公鑰
 */
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AssetBytes, AssetSource } from "./asset-source";
import { approvalMessage, type Approval } from "./hero-approval";
import { HERO_CONTRACT_VERSION, type HeroMetadata } from "./hero-slot.contract";
import type { SiteMediaError, TrustedIdentity } from "./site-media.service";

const APP_URL = process.env.R4_APP_DATABASE_URL;
const ADMIN_URL = process.env.R4_ADMIN_DATABASE_URL;
const TEST_DB = "/yy_r4ci";
const safe = (raw: string | undefined) => {
  if (!raw) return false;
  const u = new URL(raw);
  return ["localhost", "127.0.0.1"].includes(u.hostname) && decodeURIComponent(u.pathname) === TEST_DB;
};
const enabled = safe(APP_URL) && safe(ADMIN_URL);

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const KEY_ID = `key-pg04-${randomBytes(4).toString("hex")}`;
const publisher: TrustedIdentity = { id: "user:director-delegate", canPublishHero: true, canVerifyAsset: true };
const meta: HeroMetadata = {
  cx: 0.5, cy: 0.5, span: 0.4, aspect: 1, stone: { x: 0.5, y: 0.296 },
  bbox: { left: 0.3, top: 0.268, right: 0.7, bottom: 0.7 }, effects: { sweep: true, glint: true },
};

describe.skipIf(!enabled)("PG-04／PG-08 實際 Prisma 路徑（真 PostgreSQL）", () => {
  type Svc = ReturnType<typeof import("./site-media.service").createSiteMediaService>;
  let svc: Svc;
  let env: string;
  let disconnect: () => Promise<void>;
  const files = new Map<string, Uint8Array>();
  let first: { versionId: string; contentHash: string } | null = null;
  const facts = new Map<string, AssetBytes>();

  beforeAll(async () => {
    const { default: pg } = await import("pg");
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query("SET ROLE yy_owner");
    await admin.query(
      `INSERT INTO "site_media_approval_keys"("keyId","publicKey","activatedAt") VALUES ($1,$2,(now() AT TIME ZONE 'UTC') - interval '1 hour')`,
      [KEY_ID, publicKey.export({ type: "spki", format: "pem" }).toString()],
    );
    env = (await admin.query(`SELECT environment FROM "site_media_settings" WHERE id`)).rows[0].environment;
    await admin.end();

    process.env.DATABASE_URL = APP_URL; // 共用 prisma 客戶端在載入時讀取
    const { prismaSiteMediaStore } = await import("./prisma-store");
    const { createSiteMediaService } = await import("./site-media.service");
    const { prisma } = await import("../../shared/db/prisma");
    disconnect = () => prisma.$disconnect();
    const assets: AssetSource = {
      async load(key) {
        const f = facts.get(key);
        if (!f) throw new Error("missing");
        return { ...f };
      },
    };
    svc = createSiteMediaService({
      store: prismaSiteMediaStore, assets, environment: env, readsEnabled: true, writesEnabled: true, log: () => undefined,
      media: { store: { put: async () => "", get: async (k) => files.get(k) ?? null }, sanitize: async (b) => b },
    });
  });
  afterAll(async () => {
    await disconnect?.();
  });

  function newAsset() {
    const bytes = new Uint8Array(randomBytes(2048));
    const hash = createHash("sha256").update(bytes).digest("hex");
    const key = `${hash}.webp`;
    files.set(key, bytes);
    facts.set(key, { width: 1000, height: 1000, hasAlpha: true, format: "lossless", fileHash: hash, byteSize: bytes.length, mimeType: "image/webp" });
    return { key, bytes };
  }
  async function generation() {
    return (await svc.readSlot()).slot?.publishGeneration ?? 0;
  }
  async function approve(action: "publish" | "rollback", targetVersionId: string, contentHash: string): Promise<Approval> {
    const u = {
      action, slotKey: "hero.ring", generation: await generation(), environment: env, keyId: KEY_ID, targetVersionId, contentHash,
      nonce: randomBytes(12).toString("hex"), issuedAt: new Date(Date.now() - 60e3).toISOString(),
      expiresAt: new Date(Date.now() + 86400e3).toISOString(), decisionRef: "WO-HERO-SLOT-01/R3", approver: "yy-engineering-director",
    };
    return { ...u, signature: sign(null, Buffer.from(approvalMessage(u)), privateKey).toString("base64") };
  }
  async function submitNew(alt: string) {
    const { key, bytes } = newAsset();
    const asset = await svc.registerAsset("admin-key:pg04", key);
    await svc.setProvenance(publisher, asset.id, { status: "verified", ref: "攝影工單 PG-04" });
    const lock0 = (await svc.readSlot()).slot!.lockVersion;
    const { version, lockVersion } = await svc.saveDraft("admin-key:pg04", {
      lockVersion: lock0, draft: { contractVersion: HERO_CONTRACT_VERSION, assetId: asset.id, alt, metadata: meta },
    });
    const sub = await svc.submit("admin-key:pg04", { lockVersion, versionId: version.id });
    return { ...sub, bytes };
  }
  const code = (p: Promise<unknown>) => p.then(() => "OK", (e: SiteMediaError) => `${e.status} ${e.code}`);

  it("PG-04 登錄→核實→草稿→送審→發布→公開讀取（全經 Prisma／yy_app）", async () => {
    const a = await submitNew("PG-04 第一版");
    await svc.publish(publisher, { lockVersion: a.lockVersion, approval: await approve("publish", a.versionId, a.contentHash) });
    first = { versionId: a.versionId, contentHash: a.contentHash };
    const pub = await svc.readPublic();
    expect(pub).toMatchObject({ alt: "PG-04 第一版" });
    expect(Buffer.from((await svc.readPublicImage(pub!.revision))!)).toEqual(Buffer.from(a.bytes));
  });

  it("PG-04 過期 lockVersion → 409；舊世代核定 → 403", async () => {
    const b = await submitNew("PG-04 第二版");
    expect(await code(svc.publish(publisher, { lockVersion: b.lockVersion - 1, approval: await approve("publish", b.versionId, b.contentHash) })))
      .toBe("409 HERO_SLOT_VERSION_CONFLICT");
    const stale = await approve("publish", b.versionId, b.contentHash);
    const staleGen = { ...stale, generation: stale.generation - 1 };
    const u = { ...staleGen } as Omit<Approval, "signature"> & { signature?: string };
    delete u.signature;
    const resigned = { ...staleGen, signature: sign(null, Buffer.from(approvalMessage(u)), privateKey).toString("base64") };
    expect(await code(svc.publish(publisher, { lockVersion: b.lockVersion, approval: resigned }))).toMatch(/^403 /);
  });

  it("PG-08 換版後舊 revision 拿不到新圖；回退與緊急撤下經入口函式生效", async () => {
    const before = (await svc.readPublic())!;
    const c = await submitNew("PG-08 新版");
    await svc.publish(publisher, { lockVersion: c.lockVersion, approval: await approve("publish", c.versionId, c.contentHash) });
    const now = (await svc.readPublic())!;
    expect(now.revision).not.toBe(before.revision);
    expect(await svc.readPublicImage(before.revision)).toBeNull();
    expect(Buffer.from((await svc.readPublicImage(now.revision))!)).toEqual(Buffer.from(c.bytes));

    expect(first).not.toBeNull();
    const lock0 = (await svc.readSlot()).slot!.lockVersion;
    await svc.rollback(publisher, { lockVersion: lock0, sourceVersionId: first!.versionId, approval: await approve("rollback", first!.versionId, first!.contentHash) });
    expect((await svc.readPublic())!.alt).toBe("PG-04 第一版");
    const lock = (await svc.readSlot()).slot!.lockVersion;
    await svc.takedown(publisher, { lockVersion: lock, reason: "PG-08 驗收撤下" });
    expect(await svc.readPublic()).toBeNull();
  });
});
