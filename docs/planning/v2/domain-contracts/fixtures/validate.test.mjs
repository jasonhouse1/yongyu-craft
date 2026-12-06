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

test("冪等：同鍵同 payload→同結果；同鍵不同 payload→409", () => {
  assert.equal(S.resend_accept_same_payload.expect.ordersCreated, 1);
  assert.equal(S.resend_accept_same_payload.expect.httpOnDuplicate, 200);
  const d = S.resend_accept_diff_payload;
  assert.notEqual(d.acceptRequests[0].requestHash, d.acceptRequests[1].requestHash);
  assert.equal(d.expect.httpStatus, 409);
});

test("報價聚合：同 Quote 兩版併發接受只建一單；接受已取代版本 409", () => {
  assert.equal(S.concurrent_accept_two_versions.expect.ordersCreated, 1);
  assert.equal(S.concurrent_accept_two_versions.expect.httpOnSecond, 409);
  assert.equal(S.quote_expired_or_superseded_accept.expect.httpStatus, 409);
});

test("授權負例：email 授權/父子/撤銷 一律 deny（不洩存在性用 404）", () => {
  for (const k of ["authz_email_denied", "authz_parent_child_denied", "authz_revoked_link_denied"]) {
    assert.equal(S[k].expect.httpStatus, 404, `${k} 應 deny`);
    assert.equal(S[k].target?.linkedToActor ?? false, false);
  }
});

test("事件：consumer inbox 去重、未註冊不丟失、通知失敗不影響核心交易", () => {
  assert.equal(S.event_dedup_consumer_inbox.expect.effectiveProcessings, 1);
  assert.equal(S.event_unregistered_not_lost.expect.notProcessedSilently, true);
  assert.equal(S.notify_fail_order_ok.expect.orderPersisted, true);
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
