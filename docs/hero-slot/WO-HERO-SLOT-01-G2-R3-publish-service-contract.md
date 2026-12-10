# WO-HERO-SLOT-01 · G2-R3 R3-F：獨立發布授權服務——權限契約草案

> 狀態：**草案 v2（設計，不實作）**。依 G2-R2 裁定「方案 B」；v2 依 G2-R3 裁定修正第 5 節錯誤承諾、加入撤下權分離與 r5 設計（R4-B）。本輪不新增任何正式服務、Railway 服務或費用。

## 1. 目的

把「發布／回退／緊急撤下」的資料庫寫入權從一般應用程式（yy_app）移出，讓「應用程式被入侵」不再等於「能發布／能消耗 nonce／能偽造撤下」。

## 2. 參與者與信任邊界

| 參與者 | 持有 | 不得持有 |
|---|---|---|
| 總監核定端 | Ed25519 **核定私鑰**（離線或獨立保管） | 任何 DB 憑證 |
| 獨立發布授權服務 | **yy_media_entry** 登入憑證（新角色，最小權限）、公鑰表唯讀 | 核定私鑰、yy_app／yy_owner 憑證 |
| 受控 DB 入口（r4） | SECURITY DEFINER 函式（擁有者 yy_media_publisher，NOLOGIN） | — |
| 一般應用程式 yy_app | 草稿、送審、素材登錄、讀取 | 發布服務憑證；**入口函式 EXECUTE（將收回）** |
| 公開讀取 | 公鑰表唯讀 | — |

## 3. 資料庫權限變更（r5 草案，未執行）

```sql
CREATE ROLE yy_media_entry LOGIN NOINHERIT;                 -- 只給發布授權服務
REVOKE EXECUTE ON FUNCTION site_media_publish(...), site_media_rollback(...), site_media_takedown(...) FROM yy_app;
GRANT  EXECUTE ON FUNCTION site_media_publish(...), site_media_rollback(...), site_media_takedown(...) TO yy_media_entry;
GRANT  USAGE ON SCHEMA public TO yy_media_entry;
GRANT  SELECT ON "site_media_settings", "site_media_approval_keys", "site_media_slots",
               "site_media_versions", "media_assets" TO yy_media_entry;  -- 驗章與前置檢查用，無任何寫入權
-- yy_app 保留：site_media_ensure_slot、site_media_read_published、草稿／送審／素材相關權限
```

## 4. 服務 API 契約（內部網路，不對外）

| 端點 | 呼叫者 | 輸入 | 服務端驗證（全部通過才呼叫 DB 入口） |
|---|---|---|---|
| `POST /publish` | 後台（代轉） | slotKey、versionId、expectedLock、核定 JSON、個人身分權杖 | Ed25519 驗章（公鑰表）、keyId 有效且未撤銷、世代＝目前、環境＝本服務設定、時效、個人身分具發布權 |
| `POST /rollback` | 後台（代轉） | slotKey、sourceVersionId、expectedLock、核定、身分權杖 | 同上＋來源曾合法發布（事件簽章重驗） |
| `POST /takedown` | 後台（代轉） | slotKey、expectedLock、理由、身分權杖 | 個人身分具撤下權、理由 1–500 字；**不需核定** |

- 身分權杖由身分系統簽發（目前不存在 → 服務一律拒絕，與現況 503 一致）。
- 服務只把驗證過的參數傳給 DB 入口；DB 入口仍保留 nonce 唯一、狀態不變量、稽核（縱深防禦）。
- 服務自身不保存狀態；所有決定以 DB 交易為準。

## 5. 安全承諾（v2 修正）

v1 第 2 項「發布服務 DB 憑證外洩時，攻擊者仍需合法 Ed25519 核定才能發布」**不成立**，已撤回：DB 端不驗 Ed25519，持有 `yy_media_entry` 憑證者可繞過服務驗章直接呼叫 DB 入口。正確承諾如下：

1. **一般應用程式遭入侵，不能直接執行發布／回退／撤下**（yy_app 無入口 EXECUTE，由 DB 權限保證）。
2. **發布服務的憑證與執行環境必須受保護**；它是寫入授權的信任邊界。
3. **發布服務本身遭入侵，DB 狀態仍可能被破壞**（消耗 nonce、推進世代、取代版本、撤下）。
4. **公開讀取驗章是縱深防禦**：偽造核定的發布不會對外顯示，但不能取代 DB 寫入授權，也不能防止服務中斷。
5. 核定私鑰不進入任何線上服務。
6. 失敗一律回滾：nonce、事件、指標不留痕（PG-07 已驗）。
7. 鑰匙撤銷提交後，不再有使用該鑰匙的發布成功提交（R4-A 交易鎖，CI 雙向競態驗證）。

## 5a. 權限分離（v2 新增）

撤下與發布分屬不同 DB 角色與不同身分權限，任一憑證外洩不得同時取得兩種能力：

| DB 角色 | 可執行入口 | 持有者 |
|---|---|---|
| `yy_media_entry_publish` | site_media_publish、site_media_rollback | 發布授權服務（發布模組） |
| `yy_media_entry_takedown` | site_media_takedown | 發布授權服務（撤下模組，獨立憑證） |
| `yy_owner` | site_media_set_key_status（撤銷／退役） | 人工維運，不在任何線上服務 |
| `yy_app` | ensure_slot、read_published、草稿／送審／素材 | 一般應用程式 |

身分權限對應 H02／K06 共用權限：`hero.publish`、`hero.takedown`、`hero.asset.verify` 三個權限分開授予。

## 5b. SQL r5 草案（未執行，僅設計）

```sql
CREATE ROLE yy_media_entry_publish  LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE yy_media_entry_takedown LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
REVOKE EXECUTE ON FUNCTION site_media_publish(text,text,int,int,jsonb,text,text,text),
  site_media_rollback(text,text,int,int,jsonb,text,text,text,text),
  site_media_takedown(text,int,text,text,text) FROM yy_app;
GRANT EXECUTE ON FUNCTION site_media_publish(text,text,int,int,jsonb,text,text,text),
  site_media_rollback(text,text,int,int,jsonb,text,text,text,text) TO yy_media_entry_publish;
GRANT EXECUTE ON FUNCTION site_media_takedown(text,int,text,text,text) TO yy_media_entry_takedown;
GRANT USAGE ON SCHEMA public TO yy_media_entry_publish, yy_media_entry_takedown;
GRANT SELECT ON "site_media_slots", "site_media_versions" TO yy_media_entry_publish, yy_media_entry_takedown;
GRANT SELECT ON "site_media_settings", "site_media_approval_keys", "media_assets" TO yy_media_entry_publish;
ALTER ROLE yy_media_entry_publish  SET TimeZone = 'UTC';
ALTER ROLE yy_media_entry_takedown SET TimeZone = 'UTC';
```

r5 驗收（上線前於 CI 執行）：yy_app 呼叫三入口皆 permission denied；publish 角色不能撤下、takedown 角色不能發布；兩角色皆不能改公鑰表、不能 SET ROLE 成 publisher；兩角色預設交易隔離為 READ COMMITTED（R4-A 共享鎖後讀最新狀態的前提）。

上線順序：先部署發布授權服務並以新角色驗證 → 再收回 yy_app 的入口 EXECUTE（同一 migration 內完成，避免空窗）。

## 6. 殘餘信任（如實）

發布授權服務本身、DB 管理者（yy_owner／superuser）、身分系統屬可信運算基礎；本方案不宣稱消除所有入侵風險。

## 7. 待決事項（需 PO／WEB-GPT）

- 服務部署位置與網路隔離方式（本輪不新增 Railway 服務）。
- 身分權杖格式與簽發方。
- 撤下權限是否與發布權限分離。
- r5 權限變更的上線順序（先上服務、再收回 yy_app EXECUTE）。
