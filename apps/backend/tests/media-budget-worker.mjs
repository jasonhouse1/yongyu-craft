// 雙程序離線驗收。所有查詢均在驅動邊界攔截，沒有網路連線。
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.ts";
import { createMediaAccess, mediaBusy } from "../src/modules/work/media-access.ts";
import { mediaRevision } from "../src/modules/work/media-authority.ts";
import { createInquiryLimits } from "../src/shared/middleware/inquiry-limits.ts";
import { inquiryFixture } from "../../frontend/tests/site/inquiry-fixture.mjs";

const url = "/media/00000000-0000-4000-8000-000000000036.webp";
const sha256 = "a".repeat(64);
const source = { version: 1, revision: 1, withdrawals: [], approvals: [{
  workId: "sample", url, sha256, kind: "image", scope: "public-work",
  approvedBy: "合成測試", approvedAt: "2020-01-01T00:00:00.000Z",
}] };
const { binding } = mediaRevision(source);
let resume;
const held = new Promise(resolve => { resume = resolve; });
let media = 0;
let business = 0;
let releaseReads;
const allReads = new Promise(resolve => { releaseReads = resolve; });
let reached;
const full = new Promise(resolve => { reached = resolve; });

class OfflineClient extends EventEmitter {
  _queryable = true;
  connect(done) { queueMicrotask(done); }
  end(done) { queueMicrotask(done); }
  query({ text }, _values, callback) {
    const result = this.execute(text);
    if (!callback) return result;
    result.then(data => callback(null, data), callback);
  }
  async execute(text) {
    if (/^(BEGIN|COMMIT|ROLLBACK|SET TRANSACTION)/.test(text) || text.includes("set_config")) {
      return { rowCount: 0, fields: [], rows: [] };
    }
    if (text.includes('"snapshot_sequences"')) {
      return { fields: [{ name: "scope", dataTypeID: 25 }, { name: "currentSeq", dataTypeID: 20 }],
        rows: [[binding.scope, "1"]] };
    }
    if (text.includes('"works"')) {
      if (++media === 6) reached();
      await held;
      return { fields: ["id", "status", "coverImage", "images", "videoUrl"].map(name => ({
        name, dataTypeID: name === "images" ? 3802 : 25,
      })), rows: [["sample", "published", url, "[]", null]] };
    }
    if (text.includes('"inquiries"')) {
      if (++business === 4) releaseReads();
      await allReads;
      return { fields: [{ name: "id", dataTypeID: 25 }], rows: [["sample"]] };
    }
    throw Error("非預期查詢");
  }
}

const pool = new pg.Pool({ Client: OfflineClient });
assert.equal(pool.Client, OfflineClient);
assert.equal(pool.options.max, 10);
const db = new PrismaClient({ adapter: new PrismaPg(pool) });
const access = createMediaAccess(source, db);
const flow = inquiryFixture();
let borrowed = 0;
let released = 0;
flow.faults.acquireTransaction = async () => {
  const connection = await pool.connect();
  borrowed++;
  return () => { connection.release(); released++; };
};
const limits = createInquiryLimits();
const req = { ip: "192.0.2.1" };
let admitted = 0;
let rejected = 0;
const res = { set() { return this; }, status(code) { assert.equal(code, 429); rejected++; return this; }, json() {} };
for (let i = 0; i < 101; i++) limits.media(req, res, () => { admitted++; });
await db.$connect();
const project = await access.projector();
assert.equal(project({ id: "sample", status: "published", coverImage: url }).coverImage, url + "?v=" + sha256);
process.send("ready");
await once(process, "message");
const pending = Array.from({ length: 6 }, () => access.resolve(url));
try {
  await Promise.race([full, Promise.race(pending).then(() => { throw Error("查核提早結束"); })]);
  assert.equal(await access.resolve(url), mediaBusy);
  assert.equal((await access.projector())({ id: "sample", status: "published", coverImage: url }).coverImage, "");
  const reads = await Promise.all(Array.from({ length: 4 }, (_, index) =>
    db.inquiry.findMany({ where: { id: "test" + index }, select: { id: true } })));
  assert.ok(reads.every(rows => rows[0]?.id === "sample"));
  assert.equal(pool.totalCount, 10);
  assert.equal(pool.totalCount - pool.idleCount, 6);
  const receipt = await flow.request("POST /", { body: {
    name: "隔離測試", email: "capacity@example.invalid", message: "測試連線回收",
  } });
  assert.equal(receipt.status, 201);
  await flow.poll();
  assert.deepEqual(flow.events.map(event => event.status), ["processed", "processed"]);
  assert.equal(flow.inbox.length, 2);
  const review = await flow.request("GET /", { query: { review: "1" } });
  assert.equal(review.status, 200);
  assert.equal(review.body.total, 0);
  assert.equal(borrowed, 9); // 建單、清逾期、兩次認領／授權／回寫、對帳。
  assert.equal(released, borrowed);
  assert.equal(pool.totalCount - pool.idleCount, 6);
  process.send({ admitted, rejected, media, business, released, max: pool.options.max, total: pool.totalCount, waiting: pool.waitingCount });
  await once(process, "message");
} finally {
  resume();
  const decisions = await Promise.all(pending);
  await db.$disconnect();
  await pool.end();
  assert.ok(decisions.every(item => item?.sha256 === sha256));
}
process.disconnect();
