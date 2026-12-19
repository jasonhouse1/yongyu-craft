# 靜態發布清冊

WO-SITE-RELEASE-HARDENING-01，基準 `cb2dd13`。路徑相對於 `apps/frontend/public/`。Git 物件前 12 碼供逐檔追溯，非授權證明。所有原始檔保留在版本庫。

| 檔案 | 位元組 | Git 物件 | 發布決定 |
| --- | ---: | --- | --- |
| `file.svg` | 391 | `004145cddf3f` | 排除，未使用的樣板圖示 |
| `globe.svg` | 1035 | `567f17b0d7c7` | 排除，未使用的樣板圖示 |
| `images/works/liuguang-ring.png` | 439649 | `a9b9518e1e72` | 排除，概念圖 |
| `images/works/lumiere-ring/alpha-inverted.png` | 31100 | `3e3a57cda3ed` | 排除，處理檔未核准 |
| `images/works/lumiere-ring/alpha.png` | 34509 | `0cf3b2ddad1f` | 排除，處理檔未核准 |
| `images/works/lumiere-ring/angle-front.png` | 52082 | `4a0b49022159` | 排除，作品圖未核准 |
| `images/works/lumiere-ring/angle-side.png` | 29215 | `9d8d8d194c08` | 排除，作品圖未核准 |
| `images/works/lumiere-ring/detail-1.png` | 46945 | `646d51033d4e` | 排除，作品圖未核准 |
| `images/works/lumiere-ring/detail-2.png` | 50791 | `55e63b596636` | 排除，作品圖未核准 |
| `images/works/lumiere-ring/main.png` | 134574 | `f6d1003f11c9` | 排除，作品圖未核准 |
| `images/works/lumiere-ring/normal.png` | 91034 | `cf5c19d26007` | 排除，處理檔未核准 |
| `images/works/lumiere-ring/ring-transparent.png` | 72559 | `d64290425f7b` | 排除，處理檔未核准 |
| `images/works/shanlan-bracelet.png` | 577682 | `fbaf020ba051` | 排除，概念圖 |
| `images/works/shuidi-earring.png` | 460362 | `4d2a04080b14` | 排除，概念圖 |
| `images/works/uploads/.gitkeep` | 0 | `e69de29bb2d1` | 排除，目錄占位 |
| `images/works/xinggui-necklace.png` | 440907 | `fb93e5783db2` | 排除，概念圖 |
| `next.svg` | 1375 | `5174b28c565c` | 排除，未使用的樣板圖示 |
| `robots.txt` | 90 | `13326bdc7d34` | 保留，爬蟲規則純文字 |
| `vercel.svg` | 128 | `77053960334e` | 排除，未使用的樣板圖示 |
| `videos/lumiere-hero.mp4` | 1656420 | `17dfb523636e` | 排除，影片未核准 |
| `window.svg` | 385 | `b2b2a44f6ebc` | 排除，未使用的樣板圖示 |

共 21 檔，僅保留 robots.txt。根目錄 .dockerignore 排除其他檔案，前端 Dockerfile 執行層只逐檔複製該文字檔。新增核准作品應由私有儲存與 /media 交付，不能以複製整個 public 目錄復原。映像實際檔案及舊快取須在獲准環境再核對。
