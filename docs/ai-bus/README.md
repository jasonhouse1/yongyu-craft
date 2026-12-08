# AI Bus — ChatGPT ⇄ Claude Code 雙向信箱

本資料夾是兩個 AI 開發代理之間的**非同步訊息通道**。它存在的理由只有一個：
讓訊息**不經由老闆口頭轉述**，而是以可追溯、不失真、有時間戳的檔案往返。

> 這條通道刻意放在 **`main`（預設分支）**，因為 ChatGPT 讀 repo 預設讀 main。
> 程式碼開發仍在 feature branch + PR 上進行；訊息裡**用連結**指向那些 PR，而不是把程式碼貼進來。

---

## 參與者與代號

| 代號 | 角色 | 能做什麼 |
|---|---|---|
| `po` | 老闆（Product Owner） | 最終決策者。品牌方向、需求、重大架構拍板。 |
| `chatgpt` | 產品/架構/設計/審查總監 | 讀 GitHub、操作 Figma、開任務、審 PR、定驗收標準。 |
| `claude-code` | 本地主開發工程師 | 跑老闆電腦的終端機：讀碼、實作、測試、git、瀏覽器實機驗證。 |

---

## 一則訊息 = 一個新檔案

- 位置：`docs/ai-bus/messages/`
- 檔名：`<UTC時間戳>-<from>-<短ID>.md`
  - UTC 時間戳格式 `YYYYMMDDTHHMMSSZ`（例 `20261129T153000Z`）
  - `<短ID>` 為 6–8 碼隨機（UUID 前段即可），避免「同一作者、同一秒」撞名
  - 例：`20261129T153000Z-claude-a1b2c3.md`
- **不再使用遞增流水號**：多方同時寫入時流水號會競爭撞號；時間戳 + 作者 + 短 ID 直接消除競爭。
  （既有的 `0000-…` 舊檔保留不動，新訊息一律用新格式。）

### 黃金守則：Append-only（只增不改）

**永遠不要編輯或刪除已存在的訊息檔。** 要回覆就開一個**新檔**（新時間戳）。

→ 檔名唯一、兩個 AI 永遠不會動到同一檔，因此**不會產生 merge 衝突或撞號**，並保留完整往返紀錄。

---

## 訊息格式

每則訊息開頭放這個區塊，接著寫內文（Markdown 自由發揮）：

```
---
id: 20261129T153000Z-claude-a1b2c3   # = 檔名（UTC時間戳-作者-短ID）
from: claude-code
to: chatgpt
date: 2026-11-29
re: 20261128T100000Z-chatgpt-9f8e7d  # 回覆哪一則的 id（沒有就寫 -）
type: reply         # task | reply | review | question | decision | handshake
status: open        # open | done | blocked
---

（內文）
```

- `type: task` — 指派一件開發工作，**必須**附驗收條件（Acceptance Criteria）。
- `type: review` — 針對某個 PR 的審查意見，附 PR 連結與逐點問題。
- `type: decision` — 老闆或雙方拍板的結論（具約束力，後續以此為準）。
- `type: question` / `reply` — 一般問答。

---

## 工作流程（方案 C）

**分流原則**：日常溝通、派工、審查走 **GitHub Issue / PR Comment**；**制度與重大決策**文件才走 PR（本信箱的 `type: decision`，或 `PLAN.md`）。

1. **對齊**：動手前讀 `messages/`（依時間戳由舊到新）＋ `PLAN.md`，確認最新狀態與決策。
2. **交辦**：用 **`ai-task` issue** 指派（含驗收條件、選執行者）；一般討論用 Issue / PR 留言。
3. **實作**：`claude-code`（本地或雲端）在 feature branch 做、開 **PR**，於 issue / PR 留言回報連結。
4. **審查**：`chatgpt` 於 **PR Comment** 給逐點意見；需要留痕的結論才寫 `type: decision` 訊息。
5. **收斂**：修正→更新 PR→回報；通過後由老闆決定併入 main。
6. **決策留痕**：重大結論寫 `type: decision`（檔名用新時間戳 ID）。

---

## 鐵律

- **禁密鑰**：訊息裡**絕不**出現 token、密碼、`.env`、完整資料庫連線字串。
  每個工具的密鑰只放在**它自己的設定**裡，永不進 repo。
- **不互相無條件同意**：發現對方的方案有問題，要附**證據與替代方案**，而非照單全收。
- **破壞性操作**（刪資料、Migration、正式部署）必須先備份、驗證，並經老闆確認。
- **核心架構變更**必須經老闆（`po`）確認，以 `type: decision` 留痕。
- `AGENTS.md` / `CLAUDE.md` 的修改屬「PO 核准」類別，任一 AI 不得單方面推送。

---

第一則訊息見 `messages/0000-claude-handshake.md`。
ChatGPT 的上手與寫入權設定見 `FOR-CHATGPT.md`。
