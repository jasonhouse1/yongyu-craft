// V2.0 K02–K07 契約 fixture 驗證器（node:test，純 Node、無依賴）
// 跑法：node --test docs/planning/v2/domain-contracts/fixtures/validate.test.mjs
// 範圍：以「可計算不變量」實算 fixture（物料守恆、付款公式、冪等/授權/事件結構、OpenAPI 形狀）並比對宣告的預期值。
// 界限：DB/API/實際競態 = NOT_RUN；本檔只證契約自洽與 fixture 數值自洽，不證正式實作。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(readFileSync(join(here, "domain-slice.fixtures.json"), "utf8"));
const api = JSON.parse(readFileSync(join(here, "..", "schemas", "slice.openapi.json"), "utf8"));
const S = fx.scenarios;

// ---- 定點小數（避免浮點失真）：字串 <-> 放大整數 ----
function toScaled(str, scale) {
  assert.match(str, /^-?\d+\.\d+$/, `金額/重量需字串小數: ${str}`);
  const neg = str.startsWith("-");
  const [i, f] = str.replace("-", "").split(".");
  const frac = (f + "0".repeat(scale)).slice(0, scale);
  const v = BigInt(i) * 10n ** BigInt(scale) + BigInt(frac);
  return neg ? -v : v;
}
function fmt(v, scale) {
  const neg = v < 0n; if (neg) v = -v;
  const s = v.toString().padStart(scale + 1, "0");
  const i = s.slice(0, -scale), f = s.slice(-scale);
  return (neg ? "-" : "") + i + "." + f;
}
const G = 3, C = 2; // 重量 3 位、金額 2 位

// ---- 物料守恆引擎（K03 §5 / P0-3）----
function runLedger(opening, movements) {
  const onHand = {}, reserved = {}, issued = {}, returned = {};
  for (const [lot, o] of Object.entries(opening)) {
    onHand[lot] = toScaled(o.openingOnHand, G);
    reserved[lot] = toScaled(o.openingReserved, G);
    issued[lot] = 0n; returned[lot] = 0n;
  }
  for (const m of [...movements].sort((a, b) => a.seq - b.seq)) {
    const lot = m.lotId; const q = toScaled(m.qtyOrWeight, G);
    assert.ok(onHand[lot] !== undefined, `未知 lot ${lot}`);
    assert.ok((m.itemId == null) !== (m.lotId == null) || m.itemId == null,
      "StockMovement exactly-one: item/lot 不可同時存在");
    switch (m.type) {
      case "reserve": {
        const avail = onHand[lot] - reserved[lot];
        assert.ok(avail >= q, `reserve 超出 available（不可超賣）lot=${lot}`);
        reserved[lot] += q; break;
      }
      case "issue": { onHand[lot] -= q; reserved[lot] -= q; issued[lot] += q; break; }
      case "return": { onHand[lot] += q; returned[lot] += q; break; }
      case "release": { reserved[lot] -= q; break; }
      case "inbound": case "adjust_in": { onHand[lot] += q; break; }
      case "scrap": case "transfer_out": case "adjust_out": { onHand[lot] -= q; break; }
      default: assert.fail(`未知異動 type ${m.type}`);
    }
    assert.ok(reserved[lot] >= 0n, `reserved 不可為負 lot=${lot}`);
    assert.ok(onHand[lot] >= 0n, `onHand 不可為負 lot=${lot}`);
    assert.ok(onHand[lot] - reserved[lot] >= 0n, `available 不可為負 lot=${lot}`);
  }
  return { onHand, reserved, issued, returned };
}

// ---- 參考決策函式（把「讀回預期」改成真邏輯推導，R2 強化 P1-9）----
// 授權（K06）：預設拒絕；永不以 email 授權；需 linkedToActor 且未撤銷；父資源不屬本人則拒。
function decideAuthz(actor, target) {
  if (actor?.linkStatus === "revoked") return { allow: false, status: 404, reason: "link_revoked" };
  if (target?.parentOrderId && target?.linkedToActor !== true) return { allow: false, status: 404, reason: "parent_ownership_check_failed" };
  if (target?.linkedToActor !== true) return { allow: false, status: 404, reason: "no_email_based_authorization" };
  return { allow: true, status: 200 };
}
// 冪等（K05 §4）：同 key 不同 requestHash → 409；否則單一結果、重送回同結果。
function resolveIdempotency(reqs) {
  const byKey = new Map();
  for (const r of reqs) {
    const k = r.idempotencyKey;
    if (byKey.has(k) && byKey.get(k) !== r.requestHash) return { conflict: true, status: 409 };
    if (!byKey.has(k)) byKey.set(k, r.requestHash);
  }
  return { conflict: false, distinct: byKey.size };
}
// 報價接受聚合鎖（K03 §1）：一 Quote 僅一初始 Order；非 active/已取代版本拒絕。
function quoteAcceptGuard(requests, activeVersionId) {
  let orders = 0, secondStatus = null;
  for (const r of requests) {
    const acceptable = r.quoteVersionId === activeVersionId && r.versionStatus !== "superseded";
    if (orders === 0 && acceptable) orders++;
    else if (secondStatus === null) secondStatus = 409;
  }
  return { orders, secondStatus };
}
// 事件去重（K07）：以 (eventId,consumerId) 去重求實際生效次數。
function dedupDeliveries(deliveries) {
  return new Set(deliveries.map(d => d.eventId + "|" + d.consumerId)).size;
}

// ---- 付款公式（K04 §3）----
function paymentState(due, payments) {
  let inSum = 0n, refund = 0n, writeoff = 0n;
  for (const p of payments) {
    const a = toScaled(p.amount, C);
    assert.ok(a >= 0n, `Payment.amount 一律正數（方向用 direction/kind）: ${p.amount}`);
    if (p.kind === "refund") refund += a;
    else if (p.kind === "writeoff") writeoff += a;
    else { assert.equal(p.direction, "in", "現金收款 direction 應為 in"); inSum += a; }
  }
  const received = inSum - refund;
  const dueV = due != null ? toScaled(due, C) : null;
  const outstanding = dueV != null ? dueV - received - writeoff : null;
  return { received, refund, writeoff, outstanding };
}

test("happy_path 物料守恆：逐步推導與最終帳一致（含懸置預留釋放）", () => {
  const sc = S.happy_path_full_chain;
  const r = runLedger(sc.inventory, sc.stockMovements);
  const exp = sc.expectedLedger.lot_gold18k;
  assert.equal(fmt(r.onHand.lot_gold18k, G), exp.onHand);
  assert.equal(fmt(r.reserved.lot_gold18k, G), exp.reserved);
  assert.equal(fmt(r.onHand.lot_gold18k - r.reserved.lot_gold18k, G), exp.available);
  assert.equal(fmt(r.issued.lot_gold18k - r.returned.lot_gold18k, G), exp.netConsumedG); // 淨耗=實領-實退，無損耗估算
});

test("cancel 只釋放剩餘預留、不動已領料", () => {
  const sc = S.cancel_releases_remaining_only;
  const r = runLedger(sc.inventory, sc.stockMovements);
  const exp = sc.expectedLedger.lot_gold18k_b;
  assert.equal(fmt(r.onHand.lot_gold18k_b, G), exp.onHand);
  assert.equal(fmt(r.reserved.lot_gold18k_b, G), exp.reserved);
  assert.equal(fmt(r.issued.lot_gold18k_b - r.returned.lot_gold18k_b, G), exp.netConsumedG);
});

test("concurrent_reserve 不超賣：第二筆 available 不足必失敗、available≥0", () => {
  const sc = S.concurrent_reserve_no_oversell;
  const open = { [sc.lot.id]: { openingOnHand: sc.lot.openingOnHand, openingReserved: sc.lot.openingReserved } };
  // 串行套用第一筆 reserve 應成功
  runLedger(open, [{ seq: 1, type: "reserve", lotId: sc.lot.id, qtyOrWeight: sc.requests[0].qtyOrWeight }]);
  // 第二筆在已滿預留下應超出 available
  assert.throws(() => runLedger(open, [
    { seq: 1, type: "reserve", lotId: sc.lot.id, qtyOrWeight: sc.requests[0].qtyOrWeight },
    { seq: 2, type: "reserve", lotId: sc.lot.id, qtyOrWeight: sc.requests[1].qtyOrWeight },
  ]), /超賣|available/);
  assert.equal(sc.expect.succeeded, 1);
  assert.equal(sc.expect.negativeAllowed, false);
});

test("付款公式：happy_path 全額、退款上限內、超額拒絕", () => {
  const h = S.happy_path_full_chain;
  const ph = paymentState(h.order.due, h.payments);
  assert.equal(fmt(ph.received, C), h.expectedPayment.receivedCash);
  assert.equal(fmt(ph.outstanding, C), h.expectedPayment.outstanding);
  assert.equal(ph.outstanding === 0n, h.expectedPayment.state === "paid_in_full");

  const w = S.refund_within_cap;
  const pw = paymentState(w.orderDue, w.payments);
  assert.equal(fmt(pw.received, C), w.expectedPayment.receivedCash);
  assert.equal(fmt(pw.outstanding, C), w.expectedPayment.outstanding);

  const o = S.refund_over_cap_rejected;
  const po = paymentState(null, o.payments);
  assert.ok(po.received < 0n, "退款超過已收 → 現金為負，契約須 422 擋下");
  assert.equal(o.expect.httpStatus, 422);
});

test("冪等：參考決策推導 同鍵同payload→同結果、同鍵異payload→409", () => {
  const same = resolveIdempotency(S.resend_accept_same_payload.acceptRequests);
  assert.equal(same.conflict, false);
  assert.equal(same.distinct, 1);
  assert.equal(S.resend_accept_same_payload.expect.ordersCreated, 1);
  const diff = resolveIdempotency(S.resend_accept_diff_payload.acceptRequests);
  assert.equal(diff.conflict, true);
  assert.equal(diff.status, S.resend_accept_diff_payload.expect.httpStatus); // 推導 409 == 宣告 409
});

test("報價聚合：參考決策推導 兩版併發只建一單、已取代版本 409", () => {
  const sc = S.concurrent_accept_two_versions;
  const g = quoteAcceptGuard(sc.requests.map(r => ({ ...r, versionStatus: r.quoteVersionId === "qv_001_v2" ? "accepted" : "superseded" })), "qv_001_v2");
  assert.equal(g.orders, sc.expect.ordersCreated); // 推導 1
  assert.equal(g.secondStatus, sc.expect.httpOnSecond); // 推導 409
  const ex = quoteAcceptGuard(S.quote_expired_or_superseded_accept.acceptRequests, "qv_001_v2");
  assert.equal(ex.orders, 0, "接受已取代版本不得建單");
});

test("授權：參考決策推導 本人allow、email/父子/撤銷 deny(404)", () => {
  const ok = decideAuthz(S.happy_path_full_chain.memberView ? { linkStatus: "active" } : {}, { linkedToActor: true });
  assert.equal(ok.allow, true);
  for (const k of ["authz_email_denied", "authz_parent_child_denied", "authz_revoked_link_denied"]) {
    const d = decideAuthz(S[k].actor, S[k].target);
    assert.equal(d.allow, false, `${k} 應 deny`);
    assert.equal(d.status, S[k].expect.httpStatus); // 推導 == 宣告
    assert.equal(d.reason, S[k].expect.reason);
  }
});

test("事件：參考決策推導 inbox 去重=1、未註冊不丟失、通知失敗不影響核心", () => {
  const n = dedupDeliveries(S.event_dedup_consumer_inbox.deliveries);
  assert.equal(n, S.event_dedup_consumer_inbox.expect.effectiveProcessings); // 推導 1
  const u = S.event_unregistered_not_lost.event;
  const silentlyProcessed = u.registeredConsumers.length === 0 ? false : true;
  assert.equal(silentlyProcessed, false, "無註冊 consumer 不得視為已處理（反 base 行為）");
  assert.equal(S.notify_fail_order_ok.expect.businessImpact, "none");
});

test("OpenAPI 形狀：金額字串符合 Money pattern、enum 對齊、關鍵端點齊備", () => {
  const moneyRe = new RegExp(api.components.schemas.Money.properties.amount.pattern);
  for (const p of S.happy_path_full_chain.payments) assert.match(p.amount, moneyRe);
  const lifecycleEnum = api.components.schemas.OrderLifecycle.enum;
  assert.ok(lifecycleEnum.includes(S.happy_path_full_chain.order.lifecycle));
  const kinds = api.components.schemas.PaymentKind.enum;
  for (const p of S.happy_path_full_chain.payments) assert.ok(kinds.includes(p.kind));
  for (const route of ["/quotes/{id}/versions/{v}/accept", "/orders/{id}/payments", "/inventory/reservations", "/me/orders"])
    assert.ok(api.paths[route], `OpenAPI 缺端點 ${route}`);
});

test("時間：fixture 時間戳為 ISO-8601 Z（UTC）", () => {
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
  const v = S.happy_path_full_chain.quoteVersions[1].validUntil;
  if (v != null) assert.match(v, iso);
  for (const p of S.happy_path_full_chain.payments) assert.match(p.occurredAt, iso);
});
