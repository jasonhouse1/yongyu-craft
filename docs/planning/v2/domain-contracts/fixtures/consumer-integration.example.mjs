// 消費端接入範例（contract-first）：其他開發路線（B 會員 / G 報表 / C 銷售）如何「正式接入」
// 已開放接入的契約（本包 R2 判定）：K04 金額/時間、K05 slice、K03 核心路徑。
// 跑法：node --test docs/planning/v2/domain-contracts/fixtures/consumer-integration.example.mjs
// 原則：對「契約 + fixtures」開發與斷言，不連真 DB/API；mock provider 可直接回傳 fixtures。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(readFileSync(join(here, "domain-slice.fixtures.json"), "utf8"));
const api = JSON.parse(readFileSync(join(here, "..", "schemas", "slice.openapi.json"), "utf8"));

// mock provider：契約定案前，各路線用它取代真 API（之後換成真 client，契約不變）
const mockProvider = {
  getMyOrders: (memberId) => {
    const sc = fx.scenarios.happy_path_full_chain;
    if (sc.customer.memberId !== memberId) return { items: [], page: 1, pageSize: 20, total: 0 };
    // 依 K05/K06：回本人訂單、遮罩內部欄位
    const o = sc.order;
    return { items: [{ id: o.id, customerId: o.customerId, acceptedQuoteVersionId: o.acceptedQuoteVersionId, lifecycle: o.lifecycle, total: { amount: o.totalAmount, currency: "TWD" } }], page: 1, pageSize: 20, total: 1 };
  },
};

// 範例 1（B 會員路線）：GET /me/orders 回應需符合 OpenAPI 形狀 + 遮罩內部欄位
test("[B] 會員摘要接入：回應符合 OpenAPI 形狀且不洩內部欄位", () => {
  const res = mockProvider.getMyOrders("mem_001");
  const required = api.components.schemas.MeOrdersPage.required; // 回應為 $ref MeOrdersPage
  for (const k of required) assert.ok(k in res, `缺必要欄位 ${k}`);
  const moneyRe = new RegExp(api.components.schemas.Money.properties.amount.pattern);
  assert.match(res.items[0].total.amount, moneyRe, "金額須 Decimal 字串");
  const forbidden = ["cost", "internalNote", "adminNote"];
  for (const f of forbidden) assert.ok(!(f in res.items[0]), `不得外洩 ${f}`);
  assert.equal(res.pageSize <= 100, true, "pageSize 上限 100");
});

// 範例 2（B 會員路線）：他人請求回空集合（K06 逐筆所有權，不以 email）
test("[B] 非本人 memberId → 空集合（預設拒絕/逐筆所有權）", () => {
  const res = mockProvider.getMyOrders("mem_999");
  assert.equal(res.total, 0);
  assert.equal(res.items.length, 0);
});

// 範例 3（G 報表路線）：實收 = Σ(現金 in) − Σ(refund)，**writeoff 不計現金**（R2-A1 反例）
test("[G] 報表接入：實收由 Payment 重算，writeoff 與退款不得算成現金", () => {
  const toCents = (s) => { const [i, f] = s.split("."); return BigInt(i) * 100n + BigInt((f + "00").slice(0, 2)); };
  const received = (payments) => {
    let v = 0n;
    for (const p of payments) {
      if (p.kind === "writeoff") continue;            // 非現金：排除
      v += (p.kind === "refund" ? -1n : 1n) * toCents(p.amount);
    }
    return v;
  };
  const h = fx.scenarios.happy_path_full_chain;
  assert.equal(received(h.payments), toCents(h.expectedPayment.receivedCash)); // 92000.00
  const w = fx.scenarios.payment_cases.writeoff_not_cash;
  assert.equal(received(w.payments), toCents(w.expect.receivedCash)); // 50.00，非 100.00
  assert.notEqual(h.order.due, null); // 應收與實收分開計，不混淆
});

// 範例 4（C 銷售路線）：接受報價的冪等/聚合約束是消費端必須尊重的契約
test("[C] 銷售接入：重送接受同鍵同 payload 不得多建單", () => {
  const reqs = fx.scenarios.resend_accept_same_payload.acceptRequests;
  const keys = new Set(reqs.map((r) => r.idempotencyKey + "|" + r.requestHash));
  assert.equal(keys.size, 1, "同鍵同 payload 應視為同一請求");
});
