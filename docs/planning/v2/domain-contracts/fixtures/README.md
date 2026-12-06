# 合成測試資料（fixtures）

> **純合成、可重現、不含任何真實客資。** 只供各路線隔離開發與 contract tests。
> **嚴禁進入正式 runtime / 正式 DB。** mock 測試成功 ≠ 真實整合成功。

## 檔案

- [`domain-slice.fixtures.json`](./domain-slice.fixtures.json)：主縱切片（公開作品→詢價→CRM→報價(2版)→接受→訂單→訂金+尾款→工單→預留/領退料/**釋放**→QC→交付→會員可見）+ 負面/重送/併發/退款/授權/事件情境，**含明確物料帳逐步預期值**。
- [`validate.test.mjs`](./validate.test.mjs)：**非零驗證器**（node:test，純 Node、無依賴）。

## 驗收（P1-9）

```
node --test docs/planning/v2/domain-contracts/fixtures/validate.test.mjs
# → 10 tests / 10 pass / 0 fail
```
驗證器**實算**物料守恆（逐步 on_hand/reserved/available + 淨耗）與付款公式（應收/實收/退款上限），並校驗冪等/授權/事件結構與 OpenAPI 形狀。
**NOT_RUN**（依設計）：實際 DB/API/真實競態鎖、孤兒資料盤點——需 H migration + 真環境（#43 為硬門）。

## 使用方式

- 作為 C/D/E/B/G 的 **mock provider** 回應與 **contract test** 輸入；消費端先對 DTO 形狀與權限斷言，不等真 API。
- ID 皆為可讀假值（`cust_...`、`q_...`、`ord_...`），非 uuid；落地時由各 service 產生真 uuid + 序號。

## 情境對應驗收（#54 T01–T05）

| fixture 情境 | 對應 | 驗證點 |
|---|---|---|
| `happy_path_full_chain` | 主 E2E | 接受→唯一訂單→訂金+尾款(全額)→工單→預留/領/退/**釋放**(含0.5g懸置)→QC→交付→會員可見；淨耗=實領−實退=6.2g |
| `resend_accept_same_payload` | T02 | 同鍵同 payload → 回同一 Order、不重建 |
| `resend_accept_diff_payload` | T02/P1-6 | 同鍵**不同 payload** → 409 |
| `concurrent_accept_two_versions` | T02/P0-1 | 同 Quote 兩版併發接受 → 只建一單 |
| `quote_expired_or_superseded_accept` | T02 | 接受已過期/被取代版本 → 409 |
| `concurrent_reserve_no_oversell` | T03/P0-3 | 併發預留 → 不超賣、available≥0、整筆回滾 |
| `cancel_releases_remaining_only` | P0-3 | 取消只釋放剩餘預留、不動已領料 |
| `refund_within_cap` / `refund_over_cap_rejected` | K04 | 退款上限內通過；超額 → 422 |
| `authz_email_denied` / `authz_parent_child_denied` / `authz_revoked_link_denied` | T01/K06 | email 授權/父子/撤銷 → deny(404) |
| `event_dedup_consumer_inbox` / `event_unregistered_not_lost` / `notify_fail_order_ok` | T05/K07 | inbox 去重、未註冊不丟失、通知失敗不影響核心交易 |

> 數字為示意合成值,**非 PO 核准的費率/比例**（R3）。validator 只證契約與 fixture 數值自洽，不證正式實作；合成資料**不進正式 runtime**。
