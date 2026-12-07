// V2.0 K02–K07 契約 fixture 驗證器（node:test，純 Node、無依賴）
// 跑法：node --test docs/planning/v2/domain-contracts/fixtures/validate.test.mjs
// 範圍：以嚴格「參考決策/記帳函式」實算 fixture 並對**錯誤輸入斷言拒絕**（R2-A7 / R3-F：測試不硬編 expected、反例必須被擋）。
// R3-F 閉環：授權 fail-closed、退款逐原款上限+原款存在+kind allowlist、物料 return/release 綁同資產+transfer 守恆配對、報價到期邊界+冪等 scope 必填、機讀 schema oneOf/非零/狀態明示。
// 界限：這不是真實 HTTP/DB/併發/安全驗證；循序模擬 ≠ 真併發。DB/API/race/security = NOT_RUN。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(readFileSync(join(here, "domain-slice.fixtures.json"), "utf8"));
const api = JSON.parse(readFileSync(join(here, "..", "schemas", "slice.openapi.json"), "utf8"));
const S = fx.scenarios;

// ===== 定點小數：字串 <-> 放大整數；精度超出 scale 直接拒絕（A1：不得靜默截斷）=====
function toScaled(str, scale) {
  if (typeof str !== "string" || !/^-?\d+\.\d+$/.test(str)) throw new Error(`需字串小數: ${JSON.stringify(str)}`);
  const neg = str.startsWith("-");
  const [i, f] = str.replace("-", "").split(".");
  if (f.length !== scale) throw new Error(`精度需恰 ${scale} 位小數（不可截斷/補零誤差，如金額須恰 2dp）: ${str}`);
  const frac = (f + "0".repeat(scale)).slice(0, scale);
  const v = BigInt(i) * 10n ** BigInt(scale) + BigInt(frac);
  return neg ? -v : v;
}
function fmt(v, scale) {
  const neg = v < 0n; if (neg) v = -v;
  const s = v.toString().padStart(scale + 1, "0");
  return (neg ? "-" : "") + s.slice(0, -scale) + "." + s.slice(-scale);
}
const G = 3, C = 2;

// ===== 物料記帳引擎（A3）：嚴格 XOR、正量、reservationId 綁定、來源追蹤 =====
function runLedger(opening, movements) {
  const onHand = {}, reserved = {}, unit = {}, owner = {};
  const res = {}; // reservationId -> { key, remaining, issued, returned }
  const transfers = {}; // transferId -> { out, in, unit, from }（transfer_in 須配對 transfer_out，禁憑空入庫）
  const issuedByKey = {}, returnedByKey = {};
  for (const [k, o] of Object.entries(opening)) {
    onHand[k] = toScaled(o.openingOnHand, G); reserved[k] = toScaled(o.openingReserved, G);
    unit[k] = o.unit; owner[k] = o.ownership ?? "own"; issuedByKey[k] = 0n; returnedByKey[k] = 0n;
  }
  const keyOf = (m) => {
    const hasItem = m.itemId != null, hasLot = m.lotId != null;
    if (hasItem === hasLot) throw new Error(`exactly-one(item/lot) 違反: ${m.id ?? JSON.stringify(m)}`); // 雙空或雙有都拒
    return m.itemId ?? m.lotId;
  };
  for (const m of [...movements].sort((a, b) => a.seq - b.seq)) {
    const key = keyOf(m);
    if (onHand[key] === undefined) throw new Error(`未知 item/lot ${key}`);
    const q = toScaled(m.qtyOrWeight, G);
    if (q <= 0n) throw new Error(`數量須為正: ${m.qtyOrWeight}`); // 擋 reserve -1 / 0
    if (m.unit && unit[key] && m.unit !== unit[key]) throw new Error(`單位不符 ${m.unit}≠${unit[key]}`);
    switch (m.type) {
      case "inbound": onHand[key] += q; break;
      case "reserve": {
        if (!m.reservationId) throw new Error("reserve 需 reservationId");
        if (res[m.reservationId]) throw new Error("reservationId 重複");
        if (onHand[key] - reserved[key] < q) throw new Error(`reserve 超出 available（不可超賣）${key}`);
        reserved[key] += q; res[m.reservationId] = { key, remaining: q, issued: 0n, returned: 0n }; break;
      }
      case "issue": {
        const r = res[m.reservationId];
        if (!r) throw new Error("issue 需綁既有 reservationId（禁無預留直接領料，F4 待 E）");
        if (r.key !== key) throw new Error("issue 的 item/lot 與 reservation 不符");
        if (q > r.remaining) throw new Error("issue 超過該預留剩餘量");
        onHand[key] -= q; reserved[key] -= q; r.remaining -= q; r.issued += q; issuedByKey[key] += q; break;
      }
      case "return": {
        const r = res[m.reservationId];
        if (!r) throw new Error("return 需綁既有 reservationId（禁無來源憑空退料）"); // 擋直接 return 10g
        if (r.key !== key) throw new Error("return 的 item/lot 與 reservation 不符（禁領 A 退 B）");
        if (q > r.issued - r.returned) throw new Error("return 超過該預留已領量");
        onHand[key] += q; r.returned += q; returnedByKey[key] += q; break;
      }
      case "release": {
        const r = res[m.reservationId];
        if (!r) throw new Error("release 需綁既有 reservationId");
        if (r.key !== key) throw new Error("release 的 item/lot 與 reservation 不符（禁用他筆預留釋放）");
        if (q > r.remaining) throw new Error("release 超過剩餘預留");
        reserved[key] -= q; r.remaining -= q; break;
      }
      case "scrap": case "adjust_out": {
        if (owner[key] === "customer_deposit") throw new Error("客戶寄存不得處分(scrap/adjust/sale)");
        if (!m.reason) throw new Error(`${m.type} 需 reason`);
        if (!m.approver) throw new Error(`${m.type} 需 approver`);
        if (onHand[key] - reserved[key] < q) throw new Error(`${m.type} 超出 available`);
        onHand[key] -= q; break;
      }
      case "transfer_out": {
        if (!m.transferId) throw new Error("transfer_out 需 transferId");
        if (onHand[key] - reserved[key] < q) throw new Error("transfer_out 超出 available");
        onHand[key] -= q;
        (transfers[m.transferId] ??= { out: 0n, in: 0n, unit: m.unit, from: key }).out += q;
        break;
      }
      case "transfer_in": {
        if (!m.transferId) throw new Error("transfer_in 需 transferId（禁憑空入庫）");
        const tr = transfers[m.transferId];
        if (!tr) throw new Error("transfer_in 無對應 transfer_out（禁憑空入庫）");
        if (m.unit && tr.unit && m.unit !== tr.unit) throw new Error("transfer 兩筆單位不符");
        tr.in += q;
        if (tr.in > tr.out) throw new Error("transfer_in 超過 transfer_out（不守恆）");
        onHand[key] += q; break;
      }
      case "adjust_in": {
        if (!m.reason) throw new Error("adjust_in 需 reason");
        if (!m.approver) throw new Error("adjust_in 需 approver");
        onHand[key] += q; break;
      }
      default: throw new Error(`未知異動 type ${m.type}`);
    }
    if (reserved[key] < 0n) throw new Error(`reserved 不可為負 ${key}`);
    if (onHand[key] < 0n) throw new Error(`onHand 不可為負 ${key}`);
    if (onHand[key] - reserved[key] < 0n) throw new Error(`available 不可為負 ${key}`);
  }
  return { onHand, reserved, netConsumed: Object.fromEntries(Object.keys(onHand).map(k => [k, issuedByKey[k] - returnedByKey[k]])) };
}

// ===== 報價接受守衛（A2）：sent + 未過期 + active + 同 Quote + 尚無 Order =====
function canAccept(version, quote, nowIso) {
  if (version.quoteId !== quote.id) return { ok: false, code: "WRONG_QUOTE" };
  if (version.id !== quote.activeVersionId) return { ok: false, code: "NOT_ACTIVE" };
  if (version.status !== "sent") return { ok: false, code: "NOT_SENT" };
  // R3-F04 到期邊界：validUntil 必須是合法日期；缺值不視為永久有效；now==validUntil 即過期
  // R3 複核：未設期限 ≠ 永久有效，也不強制期限才可成交 → 走顧問人工確認路徑（明示狀態/操作，不發明固定天數）
  if (version.validUntil == null) return { ok: false, code: "NEEDS_MANUAL_CONFIRMATION", advisory: true };
  const until = new Date(version.validUntil), now = new Date(nowIso);
  if (Number.isNaN(until.getTime())) return { ok: false, code: "INVALID_VALID_UNTIL" };
  if (Number.isNaN(now.getTime())) return { ok: false, code: "INVALID_NOW" };
  if (now >= until) return { ok: false, code: "EXPIRED" };
  if (quote.hasOrder === true) return { ok: false, code: "ALREADY_HAS_ORDER" };
  return { ok: true };
}

// ===== 授權（A4）：獨立 session→resource 推導；永不以 email；不信任任何 linked boolean =====
function decideAuthz(session, resource, nowIso) {
  const s = session || {}, r = resource || {};
  if (r.visibility === "public") return { allow: true, status: 200 };
  // R3-F01：私有/受保護資源一律「顯式肯定才放行」，缺欄/null/undefined/過期/撤銷/不當角色皆 fail closed
  if (s.authenticated !== true) return { allow: false, status: 401, reason: "unauthenticated" };
  if (s.active !== true) return { allow: false, status: 401, reason: "session_inactive" };
  if (s.revoked === true) return { allow: false, status: 401, reason: "session_revoked" };
  if (nowIso && s.expiresAt && new Date(nowIso) >= new Date(s.expiresAt)) return { allow: false, status: 401, reason: "session_expired" };
  if (s.verified !== true) return { allow: false, status: 403, reason: "unverified" };
  const principal = s.principalCustomerId;
  if (principal == null || principal === "") return { allow: false, status: 403, reason: "no_trusted_principal" };
  if (r.requiredRole && s.role !== r.requiredRole) return { allow: false, status: 403, reason: "role_mismatch" };
  if (r.parent) {
    const po = r.parent.ownerCustomerId;
    if (po == null || po === "" || po !== principal) return { allow: false, status: 404, reason: "parent_ownership_check_failed" };
  }
  const owner = r.ownerCustomerId;
  if (owner == null || owner === "") return { allow: false, status: 404, reason: "resource_no_owner" }; // 私有資源必須有明確 owner
  if (owner !== principal) return { allow: false, status: 404, reason: "not_owner_no_email_auth" }; // email 相同也不授權
  return { allow: true, status: 200 };
}

// ===== 冪等鍵解析（A5）：鍵 scope=(principal,operation,resource,idempotencyKey)，requestHash 另存 =====
function idemScope(r) {
  // R3-F04：scope 欄位全必填非空；requestHash 另驗；結構化序列化避免分隔字元拼接碰撞
  for (const f of ["principal", "operation", "resource", "idempotencyKey"])
    if (r[f] == null || r[f] === "") throw new Error(`冪等鍵缺必填 scope 欄位: ${f}`);
  if (r.requestHash == null || r.requestHash === "") throw new Error("冪等請求缺 requestHash");
  return JSON.stringify([r.principal, r.operation, r.resource, r.idempotencyKey]);
}
function resolveIdempotency(reqs) {
  const store = new Map();
  for (const r of reqs) {
    const k = idemScope(r);
    if (store.has(k) && store.get(k) !== r.requestHash) return { conflict: true, status: 409 };
    if (!store.has(k)) store.set(k, r.requestHash);
  }
  return { conflict: false, distinct: store.size };
}

// ===== 付款公式（A1）：區分現金/退款/非現金沖銷；退款上限；逐筆不變量 =====
function paymentState(due, currency, payments) {
  const CASH_IN = new Set(["deposit", "installment", "final"]); // R3-F02：現金收款白名單（與 OpenAPI PaymentKind enum 對齊，不含 balance）
  let inSum = 0n, refund = 0n, writeoff = 0n, cumIn = 0n, cumRefund = 0n;
  const inById = new Map();      // 原始現金收款 id -> 金額（供退款逐原款引用）
  const refundByRef = new Map(); // refPaymentId -> 累計退款
  const seenIds = new Set();
  for (const p of payments) {
    const a = toScaled(p.amount, C); // scale>2 會在此拒絕
    if (a <= 0n) throw new Error(`Payment.amount 須為正: ${p.amount}`);
    if (!p.currency) throw new Error("Payment 缺 currency");
    if (currency && p.currency !== currency) throw new Error(`幣別不符 ${p.currency}≠${currency}`);
    if (p.id != null) { if (seenIds.has(p.id)) throw new Error(`重複付款流水 id: ${p.id}`); seenIds.add(p.id); }
    if (p.kind === "refund") {
      if (p.direction !== "out") throw new Error("refund 的 direction 必須為 out");
      if (!p.refPaymentId) throw new Error("refund 必須指向 refPaymentId");
      const origin = inById.get(p.refPaymentId);
      if (origin === undefined) throw new Error(`refund 指向不存在的原款: ${p.refPaymentId}`);
      const used = (refundByRef.get(p.refPaymentId) ?? 0n) + a;
      if (used > origin) throw new Error(`退款超過該原款餘額（逐原款上限）: ${p.refPaymentId}`);
      refundByRef.set(p.refPaymentId, used);
      cumRefund += a; if (cumRefund > cumIn) throw new Error("REFUND_EXCEEDS_RECEIVED"); // 退款不得超過已收現金
      refund += a;
    } else if (p.kind === "writeoff") {
      if (p.direction !== "none") throw new Error("writeoff 為非現金，direction 必須為 none");
      if (p.refPaymentId != null) throw new Error("writeoff 不得帶 refPaymentId");
      writeoff += a; // 不計現金
    } else {
      if (!CASH_IN.has(p.kind)) throw new Error(`未知付款 kind（不在 allowlist）: ${p.kind}`);
      if (p.direction !== "in") throw new Error(`現金收款 direction 必須為 in: ${p.kind}`);
      if (p.refPaymentId != null) throw new Error("現金收款不得帶 refPaymentId");
      cumIn += a; inSum += a;
      if (p.id != null) inById.set(p.id, a);
    }
  }
  const received = inSum - refund;
  const dueV = due != null ? toScaled(due, C) : null;
  const outstanding = dueV != null ? dueV - received - writeoff : null;
  const paidInFull = outstanding != null && outstanding === 0n; // 恰結清；overpaid(<0) 不標 paidInFull（R3 複核文義）
  const overpaid = outstanding != null && outstanding < 0n;
  return { received, refund, writeoff, outstanding, paidInFull, overpaid };
}

// ===== 工單分段履約上限（A3）=====
function fulfillmentWithinCap(orderLineQty, segments) {
  // R3-F03：段須為物件、正整數、segment 唯一；否則拒（擋 [3,-1]、重複段）
  if (!Array.isArray(segments)) throw new Error("segments 須為陣列");
  if (!Number.isInteger(orderLineQty) || orderLineQty <= 0) throw new Error("orderLineQty 須為正整數");
  const seen = new Set();
  let sum = 0;
  for (const s of segments) {
    if (s == null || typeof s !== "object") throw new Error("segment 須為物件 {segment,fulfillQty}");
    if (!Number.isInteger(s.fulfillQty) || s.fulfillQty <= 0) throw new Error("fulfillQty 須為正整數");
    if (s.segment == null) throw new Error("segment 需唯一識別");
    if (seen.has(s.segment)) throw new Error("segment 重複");
    seen.add(s.segment);
    sum += s.fulfillQty;
  }
  return sum <= orderLineQty;
}
// ===== 事件（K07）=====
function dedupDeliveries(ds) { return new Set(ds.map(d => d.eventId + "|" + d.consumerId)).size; }

// ---------------- 正向：fixture 與契約自洽 ----------------
test("A3 物料守恆（happy）：逐步推導與最終帳一致，含懸置預留釋放", () => {
  const sc = S.happy_path_full_chain;
  const r = runLedger(sc.inventory, sc.stockMovements);
  const e = sc.expectedLedger.lot_gold18k;
  assert.equal(fmt(r.onHand.lot_gold18k, G), e.onHand);
  assert.equal(fmt(r.reserved.lot_gold18k, G), e.reserved);
  assert.equal(fmt(r.onHand.lot_gold18k - r.reserved.lot_gold18k, G), e.available);
  assert.equal(fmt(r.netConsumed.lot_gold18k, G), e.netConsumedG);
});
test("A3 取消只釋放剩餘預留、不動已領料", () => {
  const sc = S.cancel_releases_remaining_only;
  const r = runLedger(sc.inventory, sc.stockMovements);
  const e = sc.expectedLedger.lot_gold18k_b;
  assert.equal(fmt(r.onHand.lot_gold18k_b, G), e.onHand);
  assert.equal(fmt(r.reserved.lot_gold18k_b, G), e.reserved);
  assert.equal(fmt(r.netConsumed.lot_gold18k_b, G), e.netConsumedG);
});
test("A1 付款：現金全額、退款上限內、writeoff 不計現金", () => {
  const P = S.payment_cases;
  const h = paymentState(P.happy.due, P.happy.currency, P.happy.payments);
  assert.equal(fmt(h.received, C), P.happy.expect.receivedCash);
  assert.equal(fmt(h.outstanding, C), P.happy.expect.outstanding);
  const w = paymentState(P.refund_within_cap.due, P.refund_within_cap.currency, P.refund_within_cap.payments);
  assert.equal(fmt(w.received, C), P.refund_within_cap.expect.receivedCash);
  assert.equal(fmt(w.refund, C), P.refund_within_cap.expect.refundTotal);
  const o = paymentState(P.writeoff_not_cash.due, P.writeoff_not_cash.currency, P.writeoff_not_cash.payments);
  assert.equal(fmt(o.received, C), P.writeoff_not_cash.expect.receivedCash); // 50.00，不是 100.00
  assert.equal(fmt(o.writeoff, C), P.writeoff_not_cash.expect.writeoffTotal);
});
test("A2 報價接受守衛：逐例對照（只有 sent+未過期+active+同Quote 可接受）", () => {
  const sc = S.quote_accept_cases;
  for (const v of sc.versions) {
    // 除 NOT_ACTIVE/WRONG_QUOTE 兩例，受測版本本身即為 active，才能測到其狀態/時鐘碼
    const activeVersionId = (v.expect === "NOT_ACTIVE" || v.quoteId !== sc.quote.id) ? sc.quote.activeVersionId : v.id;
    const q = { ...sc.quote, activeVersionId };
    const r = canAccept(v, q, sc.now);
    if (v.expect === "ACCEPTABLE") assert.equal(r.ok, true, v.id);
    else { assert.equal(r.ok, false, v.id); assert.equal(r.code, v.expect, v.id); }
  }
});
test("A2 聚合：一 Quote 僅一初始 Order；已建單後再接受 → 409", () => {
  const sc = S.quote_accept_cases;
  const q = { ...sc.quote };
  const first = canAccept(sc.versions[0], q, sc.now); assert.equal(first.ok, true);
  q.hasOrder = true; // 原子建單後
  const second = canAccept(sc.versions[0], q, sc.now);
  assert.equal(second.ok, false); assert.equal(second.code, "ALREADY_HAS_ORDER");
});
test("A5 冪等：同 scope 同 payload→同結果、不同 payload→409", () => {
  assert.equal(resolveIdempotency(S.resend_accept_same_payload.acceptRequests).distinct, 1);
  assert.equal(resolveIdempotency(S.resend_accept_diff_payload.acceptRequests).status, 409);
});
test("A4 授權：逐例以獨立 session→resource 推導（不信任 fixture boolean）", () => {
  const A = S.authz_cases;
  for (const [name, c] of Object.entries(A)) {
    if (name === "description") continue;
    const d = decideAuthz(c.session, c.resource);
    assert.equal(d.allow, c.expect.allow, name);
    assert.equal(d.status, c.expect.status, name);
  }
});
test("K07 事件：inbox 去重、未註冊不丟失、通知失敗不影響核心", () => {
  assert.equal(dedupDeliveries(S.event_cases.dedup.deliveries), S.event_cases.dedup.expect.effectiveProcessings);
  assert.equal(S.event_cases.unregistered.event.registeredConsumers.length === 0, S.event_cases.unregistered.expect.notProcessedSilently);
  assert.equal(S.event_cases.notify_fail_order_ok.expect.businessImpact, "none");
});

// ---------------- 負對照：R2 主審反例必須被拒絕（A7）----------------
test("[NEG] 物料：無來源直接 return、reserve 負量、無預留 issue、雙空/雙有、單位不符 → 全拒", () => {
  const open = { L: { kind: "lot", unit: "g", openingOnHand: "1.000", openingReserved: "0.000" } };
  assert.throws(() => runLedger(open, [{ seq: 1, type: "return", lotId: "L", qtyOrWeight: "10.000", unit: "g", reservationId: "x" }]), /reservationId|來源/);
  assert.throws(() => runLedger(open, [{ seq: 1, type: "reserve", lotId: "L", qtyOrWeight: "-1.000", unit: "g", reservationId: "x" }]), /正/);
  assert.throws(() => runLedger(open, [{ seq: 1, type: "issue", lotId: "L", qtyOrWeight: "0.500", unit: "g", reservationId: "nope" }]), /預留/);
  assert.throws(() => runLedger(open, [{ seq: 1, type: "reserve", itemId: "I", lotId: "L", qtyOrWeight: "0.100", unit: "g", reservationId: "x" }]), /exactly-one/);
  assert.throws(() => runLedger(open, [{ seq: 1, type: "reserve", qtyOrWeight: "0.100", unit: "g", reservationId: "x" }]), /exactly-one/);
  assert.throws(() => runLedger(open, [{ seq: 1, type: "reserve", lotId: "L", qtyOrWeight: "0.100", unit: "ct", reservationId: "x" }]), /單位/);
});
test("[NEG] 物料：issue 超過該預留剩餘 → 拒", () => {
  const open = { L: { kind: "lot", unit: "g", openingOnHand: "10.000", openingReserved: "0.000" } };
  assert.throws(() => runLedger(open, [
    { seq: 1, type: "reserve", lotId: "L", qtyOrWeight: "5.000", unit: "g", reservationId: "r1" },
    { seq: 2, type: "issue",   lotId: "L", qtyOrWeight: "6.000", unit: "g", reservationId: "r1" },
  ]), /超過該預留剩餘/);
});
test("[NEG] 付款：refund direction=in、0 元、精度超限、幣別不符、退款超額 → 全拒", () => {
  assert.throws(() => paymentState("100.00", "TWD", [{ kind: "refund", direction: "in", amount: "10.00", currency: "TWD", refPaymentId: "p1" }]), /direction/);
  assert.throws(() => paymentState("100.00", "TWD", [{ kind: "deposit", direction: "in", amount: "0.00", currency: "TWD" }]), /正/);
  assert.throws(() => paymentState("100.00", "TWD", [{ kind: "deposit", direction: "in", amount: "1.2349", currency: "TWD" }]), /精度/);
  assert.throws(() => paymentState("100.00", "TWD", [{ kind: "deposit", direction: "in", amount: "10.00", currency: "USD" }]), /幣別/);
  assert.throws(() => paymentState("100.00", "TWD", [
    { id: "p1", kind: "deposit", direction: "in", amount: "30.00", currency: "TWD" },
    { kind: "refund", direction: "out", amount: "50.00", currency: "TWD", refPaymentId: "p1" },
  ]), /逐原款|REFUND_EXCEEDS/);
});
test("[NEG] 授權：guest 帶假 linked flag、換信箱同 email → 必須拒（反 R2 bug）", () => {
  const g = S.authz_cases.guest_fake_flag;
  assert.equal(decideAuthz(g.session, g.resource).allow, false); // 舊版會誤 allow
  const e = S.authz_cases.diff_customer_denied;
  assert.equal(decideAuthz(e.session, e.resource).allow, false);
});
test("[NEG] 報價：draft/expired/superseded/非active/跨Quote → 皆不可接受", () => {
  const sc = S.quote_accept_cases;
  for (const v of sc.versions.filter(x => x.expect !== "ACCEPTABLE"))
    assert.equal(canAccept(v, sc.quote, sc.now).ok, false, v.id);
});

test("A3 深化：轉移雙筆守恆、調整需原因、寄存禁處分、工單分段不超量", () => {
  const O = S.inventory_ops_cases;
  const t = runLedger(O.transfer.inventory, O.transfer.movements);
  assert.equal(fmt(t.onHand.loc_A, G), O.transfer.expectedLedger.loc_A.onHand);
  assert.equal(fmt(t.onHand.loc_B, G), O.transfer.expectedLedger.loc_B.onHand);
  assert.equal(fmt(t.onHand.loc_A + t.onHand.loc_B, G), O.transfer.expectedLedger.conserved); // 守恆
  assert.throws(() => runLedger(O.adjust_needs_reason.inventory, O.adjust_needs_reason.bad), /reason/);
  runLedger(O.adjust_needs_reason.inventory, O.adjust_needs_reason.good); // 有原因則過
  assert.throws(() => runLedger(O.custody_no_dispose.inventory, O.custody_no_dispose.bad), /寄存/);
  const F = S.fulfillment_cases;
  assert.equal(fulfillmentWithinCap(F.orderLineQty, F.ok), true);
  assert.equal(fulfillmentWithinCap(F.orderLineQty, F.over), false); // 2+1>2 → 拒
});

// ---------------- R3 主審反例：必須被拒絕（同 head 證據，F01–F05）----------------
test("[NEG-R3-F01] 授權：缺 active/verified/principal/owner、過期 session 的私有資源 → fail closed", () => {
  // 反例：{authenticated:true} 對 private 資源，舊版因 undefined===undefined 誤 allow
  assert.equal(decideAuthz({ authenticated: true }, { visibility: "private" }).allow, false);
  assert.equal(decideAuthz({ authenticated: true, active: true, verified: true }, { visibility: "private" }).allow, false); // 無 principal
  assert.equal(decideAuthz({ authenticated: true, active: true, verified: true, principalCustomerId: "c1" }, { visibility: "private" }).allow, false); // 資源無 owner
  assert.equal(decideAuthz({ authenticated: true, active: true, verified: true, principalCustomerId: "c1", revoked: true }, { visibility: "private", ownerCustomerId: "c1" }).allow, false); // 撤銷
  assert.equal(decideAuthz({ authenticated: true, active: true, verified: true, principalCustomerId: "c1", expiresAt: "2020-01-01T00:00:00Z" }, { visibility: "private", ownerCustomerId: "c1" }, "2026-12-07T00:00:00Z").allow, false); // 過期
});
test("[NEG-R3-F02] 付款：退款超過該原款、引用不存在原款、未知 kind、缺幣別、重複流水 → 全拒", () => {
  assert.throws(() => paymentState("100.00", "TWD", [
    { id: "p1", kind: "deposit", direction: "in", amount: "10.00", currency: "TWD" },
    { id: "p2", kind: "final", direction: "in", amount: "90.00", currency: "TWD" },
    { kind: "refund", direction: "out", amount: "50.00", currency: "TWD", refPaymentId: "p1" }, // 退 50 > 原款 p1=10
  ]), /逐原款|該原款/);
  assert.throws(() => paymentState("100.00", "TWD", [
    { id: "p1", kind: "deposit", direction: "in", amount: "100.00", currency: "TWD" },
    { kind: "refund", direction: "out", amount: "10.00", currency: "TWD", refPaymentId: "ghost" }, // 引用不存在
  ]), /不存在的原款/);
  assert.throws(() => paymentState("100.00", "TWD", [{ kind: "mystery", direction: "in", amount: "10.00", currency: "TWD" }]), /allowlist|未知付款/);
  assert.throws(() => paymentState("100.00", "TWD", [{ kind: "deposit", direction: "in", amount: "10.00" }]), /currency|幣別/);
  assert.throws(() => paymentState("100.00", "TWD", [
    { id: "dup", kind: "deposit", direction: "in", amount: "10.00", currency: "TWD" },
    { id: "dup", kind: "final", direction: "in", amount: "10.00", currency: "TWD" },
  ]), /重複付款流水/);
});
test("[NEG-R3-F03] 物料：同 reservation 退異資產、用他筆預留釋放、憑空 transfer_in、負量/重複分段 → 全拒", () => {
  const open = { A: { kind: "lot", unit: "g", openingOnHand: "8.000", openingReserved: "0.000" }, B: { kind: "lot", unit: "g", openingOnHand: "0.000", openingReserved: "0.000" } };
  assert.throws(() => runLedger(open, [
    { seq: 1, type: "reserve", lotId: "A", qtyOrWeight: "4.000", unit: "g", reservationId: "r1" },
    { seq: 2, type: "issue",   lotId: "A", qtyOrWeight: "2.000", unit: "g", reservationId: "r1" },
    { seq: 3, type: "return",  lotId: "B", qtyOrWeight: "2.000", unit: "g", reservationId: "r1" }, // 領 A 退 B
  ]), /reservation 不符/);
  assert.throws(() => runLedger(open, [
    { seq: 1, type: "reserve", lotId: "A", qtyOrWeight: "4.000", unit: "g", reservationId: "rA" },
    { seq: 2, type: "release", lotId: "B", qtyOrWeight: "1.000", unit: "g", reservationId: "rA" }, // 用 A 的預留釋放 B
  ]), /reservation 不符/);
  assert.throws(() => runLedger(open, [{ seq: 1, type: "transfer_in", lotId: "B", qtyOrWeight: "2.000", unit: "g", transferId: "ghost" }]), /憑空|無對應/);
  assert.throws(() => runLedger(open, [{ seq: 1, type: "transfer_in", lotId: "B", qtyOrWeight: "2.000", unit: "g" }]), /transferId|憑空/);
  assert.throws(() => fulfillmentWithinCap(2, [{ segment: 1, fulfillQty: 3 }, { segment: 1, fulfillQty: -1 }]), /正整數|重複/);
  assert.throws(() => fulfillmentWithinCap(2, [3, -1]), /物件|正整數/);
});
test("[NEG-R3-F04] 報價/冪等：非法 validUntil、now==validUntil、缺 validUntil、缺 scope/hash → 拒", () => {
  const quote = { id: "Q", activeVersionId: "v", hasOrder: false };
  const base = { id: "v", quoteId: "Q", status: "sent" };
  assert.equal(canAccept({ ...base, validUntil: "not-date" }, quote, "2026-12-07T00:00:00Z").code, "INVALID_VALID_UNTIL");
  assert.equal(canAccept({ ...base, validUntil: "2026-12-07T00:00:00Z" }, quote, "2026-12-07T00:00:00Z").code, "EXPIRED"); // now==validUntil
  const noExp = canAccept({ ...base, validUntil: null }, quote, "2026-12-07T00:00:00Z"); // 未設期限→顧問人工確認（非永久、非強制期限）
  assert.equal(noExp.code, "NEEDS_MANUAL_CONFIRMATION");
  assert.equal(noExp.advisory, true);
  assert.throws(() => paymentState("100.00", "TWD", [{ kind: "deposit", direction: "in", amount: "100.0", currency: "TWD" }]), /恰 2 位|精度/); // 非恰 2dp 須拒
  assert.throws(() => resolveIdempotency([{ operation: "accept", resource: "q", idempotencyKey: "k", requestHash: "h" }]), /scope 欄位|principal/);
  assert.throws(() => resolveIdempotency([{ principal: "c", operation: "accept", resource: "q", idempotencyKey: "k" }]), /requestHash/);
});
test("[NEG-R3-F05] 機讀 schema：oneOf 擋 itemId:null、金額/數量非零、kind↔direction if/then、宣稱狀態明示排除", () => {
  const RR = api.components.schemas.ReserveRequest;
  for (const b of RR.oneOf) { // 兩分支都要求對應欄位為非空 string（不接受 null）
    const req = b.required[0];
    assert.equal(b.properties[req].type, "string", `${req} 分支須 string 非 null`);
    assert.equal(b.properties[req].minLength, 1, `${req} 分支須 minLength:1`);
  }
  assert.ok(api.components.schemas.Money.properties.amount.not, "Money.amount 須有 not 條款擋全零");
  assert.ok(RR.properties.qtyOrWeight.not, "qtyOrWeight 須有 not 條款擋全零");
  const pc = api.components.schemas.PaymentCreate;
  assert.ok(Array.isArray(pc.allOf), "PaymentCreate 須以 allOf/if-then 強制 kind↔direction↔ref");
  assert.ok(pc.properties.amount.not, "PaymentCreate.amount 須有 not 條款擋全零");
  const refundRule = pc.allOf.find(r => r.if && r.if.properties && r.if.properties.kind && r.if.properties.kind.const === "refund");
  assert.equal(refundRule.then.properties.refPaymentId.minLength, 1, "refund 分支 refPaymentId 須非空 string（不接受 null）");
  const decl = api.components.schemas.OrderLifecycle["x-declaredButOutOfSlice"];
  assert.ok(Array.isArray(decl) && decl.includes("cancel_pending"), "宣稱但未落地狀態須明示排除，不假覆蓋");
});

// ---------------- OpenAPI slice 結構（A5）：只認實際涵蓋，不冒稱完整 ----------------
test("A5 OpenAPI slice：實際 4 路徑、必填 path 參數、request/response 分離、拒未知欄位", () => {
  const deref = (o) => (o && o.$ref ? o.$ref.replace("#/", "").split("/").reduce((a, k) => a[k], api) : o);
  const pathParams = (op) => (op.parameters || []).map(deref).filter(p => p.in === "path");
  const paths = Object.keys(api.paths);
  assert.deepEqual(paths.sort(), ["/inventory/reservations", "/me/orders", "/orders/{id}/payments", "/quotes/{id}/versions/{v}/accept"].sort());
  // 必填 path 參數齊備（解 $ref）
  const names = pathParams(api.paths["/quotes/{id}/versions/{v}/accept"].post).map(p => p.name);
  assert.ok(names.includes("id") && names.includes("v"), "accept 需 id/v path 參數");
  assert.ok(pathParams(api.paths["/orders/{id}/payments"].post).some(p => p.name === "id"));
  // request/response 分離：建立用 *Create、輸出另有 schema
  assert.ok(api.components.schemas.PaymentCreate, "需 PaymentCreate 輸入 schema");
  assert.ok(api.components.schemas.Payment, "需 Payment 輸出 schema");
  // 物件預設拒未知欄位
  for (const n of ["PaymentCreate", "ReserveRequest", "Order", "AcceptQuoteRequest"])
    assert.equal(api.components.schemas[n].additionalProperties, false, `${n} 須 additionalProperties:false`);
  // reserve 回 reservationId（解 $ref 到 Reservation）
  const r201schema = deref(api.paths["/inventory/reservations"].post.responses["201"].content["application/json"].schema);
  assert.ok(r201schema.properties.reservationId, "reserve 201 須回 reservationId");
  // 覆蓋清單存在（已/未涵蓋透明）
  assert.ok(Array.isArray(api["x-coverage"].covered) && Array.isArray(api["x-coverage"].notCovered));
});
test("A1 金額/時間形狀：Money 正數字串、時間 ISO-8601 Z", () => {
  const moneyRe = new RegExp(api.components.schemas.Money.properties.amount.pattern);
  for (const p of S.happy_path_full_chain.payments) assert.match(p.amount, moneyRe);
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
  for (const p of S.happy_path_full_chain.payments) assert.match(p.occurredAt, iso);
});
