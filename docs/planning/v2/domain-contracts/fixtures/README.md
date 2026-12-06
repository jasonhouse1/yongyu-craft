# 合成測試資料（fixtures）

> **純合成、可重現、不含任何真實客資。** 只供各路線隔離開發與 contract tests。
> **嚴禁進入正式 runtime / 正式 DB。** mock 測試成功 ≠ 真實整合成功。

## 檔案

- [`domain-slice.fixtures.json`](./domain-slice.fixtures.json)：主縱切片（公開作品→詢價→CRM→報價→接受→訂單→訂金→工單→預留/領退料→品檢→交付）+ 負面/重送/併發情境。

## 使用方式

- 作為 C/D/E/B/G 的 **mock provider** 回應與 **contract test** 輸入。
- 消費端（B/G）先對 DTO 形狀與權限斷言，不等真 API。
- ID 皆為可讀假值（`cust_...`、`q_...`、`ord_...`），非 uuid；落地時由各 service 產生真 uuid + 序號。

## 情境對應驗收（#54 T01–T05）

| fixture 情境 | 對應 | 驗證點 |
|---|---|---|
| `happy_path` | 主 E2E | 接受指定版本→唯一訂單→訂金紀錄→工單→領退料→品檢→交付 |
| `resend_accept` | T02 | 重送接受同一 QuoteVersion **不多建 Order**（冪等） |
| `concurrent_reserve` | T03 | 兩筆併發預留同一庫存 → 不超賣、失敗整筆回滾 |
| `email_auth_denied` | T01/K06 | 以相同 email 取他人 Inquiry → **拒絕** |
| `quote_expired_accept` | T02 | 接受已過期/被取代版本 → 拒絕 |
| `notify_fail_order_ok` | T05 | 通知失敗但訂單/付款仍正確（業務不依賴通知） |

> 數字為示意合成值,**非 PO 核准的費率/比例**；訂金等以實際記錄呈現，不代表預設政策（R3）。
