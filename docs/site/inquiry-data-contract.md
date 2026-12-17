# 詢價、通知與內部紀錄的資料契約

WO-SITE-AUTOPILOT-03 · 2026-12-17。**本輪沿用現有資料欄位。下方新增資料表與索引均為待審提案，未變更 schema。**

## 已實作的交易與通知

1. `POST /api/inquiries` 的重試識別依第 2 輪方式轉成詢價主鍵。重試先核對原始需求，再判斷是否仍可新建作品關聯。比對含選填的 products 項目、順序、聯絡及需求欄位，排除狀態、內部備註與系統時間。相同識別內容不符回 409，舊版未帶識別的請求各自建單。
2. 新單在 Prisma 同一交易檢查作品、建立 Inquiry、寫兩筆 OutboxEvent。共用 correlationId，各有 eventId，aggregateId 指向該詢價。類型為 INQUIRY_STUDIO 與 INQUIRY_CONFIRMATION，topic 為 inquiry.mail.v2。payload 只有版本 2，執行時才讀詢價，不複製聯絡資料及備註。任何一筆事件缺失就回滾。若提交回應中斷，回 503 或客戶端逾時，沿用原識別核對。競爭寫入遇主鍵衝突，退出交易後再讀已提交紀錄。
3. 郵件輪詢在另一個交易範圍讀已提交事件。每 3 秒最多取 10 筆，以事件編號、佇列狀態及失敗次數做條件更新，只有更新一筆的工作程序可寄送。寄件期間不持有資料庫交易。兩個事件各自追蹤，無一封需要依賴另一封的結果。
4. 明確拒收或尚未設定時，每封最多嘗試 3 次。服務商回覆成功且有接單識別才標記 processed，這只能證明接受寄件。連線中斷、缺識別、模糊錯誤或逾時標為 unknown。接單後回寫中斷會留在寄送中，下一次輪詢發現已超過 5 分鐘則隔離為 unknown。禁止自動補寄結果不明或缺漏的事件。外部服務與資料庫不能共用交易，無法承諾只投遞一次。
5. 管理 API 由管理中介層驗證，查詢與更新不可快取。後台狀態及備註更新附 updatedAt 做條件檢查，衝突回 409；新增、修改或清空備註缺版本即回 400。僅改狀態可暫時省略版本。查無回 404。人工改狀態不寫 repliedAt。公開 GET 一律回 404。會員歷史暫停，已登入固定回 403 INQUIRY_HISTORY_UNAVAILABLE，無任何資料存取。回退亦維持停用。重試識別與主鍵都不能授權。
6. 讀取 `GET /api/admin/inquiries?review=1` 由詢價出發，每批 250 筆核對摘要。零事件、單封缺失、重複、重試、失敗、不明、超過 10 分鐘仍排隊、舊事件未完成都列待核對。支援同時套用 status、page、limit。在同一 RepeatableRead 快照計算當頁與總數，每次請求重新計算。無跨頁凍結；有新單時可重新整理。此模式處理量隨歷史資料增加，交易超過 10 秒會顯示讀取失敗，需做實庫壓測。

## 相容及切換條件

- 新事件狀態為 inquiry_queued → inquiry_sending → processed／failed／unknown。已明確拒收且可再試才回到 inquiry_queued。舊版通用處理器只取 pending，不能消費專用佇列。新通用處理器略過 inquiry，其他領域事件維持原流程。
- 舊 INQUIRY_SUBMITTED 合併事件即使已處理也無從分辨兩封結果。保留「舊版合併處理」標記。未完成、失敗或混合舊新事件列待核對，新版不主動重寄。切換前須盤點舊待寄量、停止舊寄件程序並安排人工接手。若回退舊版，新佇列會暫停，必須留存待處理清單。未核准任何部署。
- 新前端需要新管理 API 的詳情與通知欄位；舊後端不具備時顯示讀取失敗。應先完成後端驗收再切換畫面。移除公開查單回傳是隱私界線變更，未發現本專案前端依賴此路由。第三方介接仍須盤點。舊版忽略了 products，歷史內容無法還原，帶該欄重試有可能回 409。
- 服務端只記錯誤分類，不記識別、例外原文或聯絡資料。外層代理的存取紀錄、歷史事件 payload 與保留期間另查。30 分鐘是分頁重試資料保存期限。只要原單仍存在，後端可比對重試。獨立詢價即使同信箱、姓名及作品也不自動合併。

## 需要董事長另行核准的資料設計

| 項目 | 候選欄位、約束與交易邊界 | 相容與權限 |
| --- | --- | --- |
| 管理身分與指派 | Staff(id, role, enabled)，Inquiry.assigneeId 可空外鍵。指派與 InquiryActivity 同一交易，含變更前後值、操作者及發生時間。 | 現況為共用管理身分，無法推斷個人。導入具名登入後才開放指派；舊單一律未指派。 |
| 狀態、備註與聯繫歷程 | InquiryActivity(id, inquiryId, actorId, kind, channel, occurredAt, createdAt, visibility, note)。以 inquiryId、occurredAt、id 建索引。狀態異動和活動寫入同交易。 | 備註預設僅內部可讀，限制角色與留存期限。舊 adminNote 保留為當前備註，舊 repliedAt 不補造寄信或實際通話紀錄。 |
| 真正寄出回覆 | InquiryReply(id, inquiryId, actorId, approvedAt, templateVersion, deliveryId, createdAt)。明確核准一封才將回覆及對應事件原子寫入，投遞確認後再記時間。 | 未核准前維持外部人工聯繫。不得把客戶確認信當作人工回覆。寄件內容如需留存須另定遮罩、讀取及刪除權限。 |
| 分封投遞及告警 | InquiryDelivery(id, inquiryId, purpose, revision, eventId, state, providerRef, nextAttemptAt, claimedAt, acceptedAt, checkedAt)。唯一 (inquiryId, purpose, revision) 和 eventId，索引 (state, nextAttemptAt)。建單、投遞列和事件同交易。供應商回執另以來源及回執編號去重。 | 舊合併事件以 legacy 狀態保留，禁止推定分封成功。補寄需逐筆核對與另外核准增版。支援定期唯讀差異巡查與告警，避免前端每次掃全歷史。 |
| 作品快照與識別留存 | 可空的 workTitleAtSubmission、workVersion。若要刪除個資後仍防重，再評估獨立請求摘要與有效期限，提交時一併寫入。 | 歷史資料顯示當前公開品名及原編號。不可用目前品名冒充當年報價，不能靠請求摘要授權。 |

先核准權限、保留期限、作業流程及測試環境，再另案審查備份、資料移轉與回退。此文件不授權變更資料結構、寄信或啟用告警。
