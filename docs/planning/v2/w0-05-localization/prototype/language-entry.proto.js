/* W0-05 語言入口高擬真原型（隔離注入器）— R2（V01–V06 定向補修）
 * - 只在本機瀏覽器注入到「真實執行中的網站頁面」上取證；不修改任何正式 layout/導覽/共享元件/globals.css。
 * - 注入前可設 window.__yyLangProtoInit = {...}；之後以 window.__yyLangProto.set({...}) 切換：
 *     variant:  "H"（預設，主審推薦混合：桌面 A＋手機 B）| "A" | "B"
 *     theme:    "default" | "mothers-day"（只動受限環境光 slot；V05 已移除花瓣線稿）
 *     glyph:    "lines"（預設，文字行＋轉換弧）| "bubbles"（R1 雙對話框，留作董事長比較）
 *     packMode: "ok" | "slow" | "fail" | "offline"（V04：語言包載入狀態 mock，走本機 stub）
 *     locale:   任一已公開語系（ar 示範整頁 RTL）
 * - 閉合態一律中立圖形；展開後才由 registry 列出語言自稱。未公開語系不列出。
 * - 語言切換為原子操作：語言包載入成功前，不改變頁面 lang/dir；失敗時保留原語言並提供重試。
 * - 控制項文案 key-first（示範 zh-TW/en/ja-JP/ar，缺譯回退 en，絕不露 key）；翻譯為原型示意、未經人工審核。
 * - destroy() 會完整還原頁面：lang/dir、html class 與 overflow、inert、被隱藏的導覽、行內樣式、監聽器、計時器、請求。
 */
(() => {
  if (window.__yyLangProto) window.__yyLangProto.destroy({ keepSource: true });

  const REGISTRY = [
    ["zh-TW", "繁體中文", "ltr"], ["zh-CN", "简体中文", "ltr"], ["zh-HK", "繁體中文（香港）", "ltr"],
    ["ja-JP", "日本語", "ltr"], ["ko-KR", "한국어", "ltr"], ["vi-VN", "Tiếng Việt", "ltr"],
    ["ms-MY", "Bahasa Melayu", "ltr"], ["en", "English", "ltr"], ["fr", "Français", "ltr"],
    ["de", "Deutsch", "ltr"], ["ar", "العربية", "rtl"],
  ].map(([code, endonym, dir]) => ({ code, endonym, dir }));

  const DICT = {
    "zh-TW": { "lang.entry.label": "切換語言", "lang.panel.heading": "語言", "nav.index.heading": "目錄", "nav.menu.label": "開啟目錄",
      "lang.applied": "已套用", "lang.loading": "載入中", "lang.failed": "未能切換，已保留目前語言", "lang.offline": "目前離線，語言未變更",
      "lang.retry": "重試", "admin.lang.label": "介面語言", "admin.lang.note": "只變更後台介面；內容編輯語言與客戶通知語言另行設定。", "nav.close": "關閉" },
    "en": { "lang.entry.label": "Change language", "lang.panel.heading": "Language", "nav.index.heading": "Index", "nav.menu.label": "Open index",
      "lang.applied": "Applied", "lang.loading": "Loading", "lang.failed": "Couldn't switch. Current language kept.", "lang.offline": "You're offline. Language unchanged.",
      "lang.retry": "Retry", "admin.lang.label": "Interface language", "admin.lang.note": "Changes the admin interface only. Content-editing and customer-notification languages are set separately.", "nav.close": "Close" },
    "ja-JP": { "lang.entry.label": "言語を切り替える", "lang.panel.heading": "言語", "nav.index.heading": "目次", "nav.menu.label": "目次を開く",
      "lang.applied": "適用しました", "lang.loading": "読み込み中", "lang.failed": "切り替えできませんでした。現在の言語のままです。", "lang.offline": "オフラインのため変更されていません。", "lang.retry": "再試行", "nav.close": "閉じる" },
    "ar": { "lang.entry.label": "تغيير اللغة", "lang.panel.heading": "اللغة", "nav.index.heading": "الفهرس", "nav.menu.label": "فتح الفهرس",
      "lang.applied": "تم التطبيق", "lang.loading": "جارٍ التحميل", "lang.failed": "تعذّر التبديل. تم الإبقاء على اللغة الحالية.", "lang.offline": "أنت غير متصل. لم تتغير اللغة.", "lang.retry": "إعادة المحاولة", "nav.close": "إغلاق" },
  };

  const html = document.documentElement;
  const ORIGINAL = { lang: html.getAttribute("lang"), dir: html.getAttribute("dir"), overflow: html.style.overflow };
  const state = Object.assign({ variant: "H", theme: "default", glyph: "lines", packMode: "ok", locale: "zh-TW" },
    window.__yyLangProtoInit || {}, { open: false, mode: null, pending: null, error: null });
  delete window.__yyLangProtoInit;
  const PACK_BASE = window.__yyLangProtoPackBase || "http://localhost:3907";
  const t = (key) => (DICT[state.locale] && DICT[state.locale][key]) || DICT.en[key];
  const ns = "http://www.w3.org/2000/svg";
  const MOBILE = "(max-width:640px)";
  const isMobile = () => matchMedia(MOBILE).matches;

  const nodes = [], listeners = [], undo = [];
  const on = (el, ev, fn, opt) => { el.addEventListener(ev, fn, opt); listeners.push([el, ev, fn, opt]); };
  let timers = [], inflight = null;

  // —— 圖示 ——（V01：預設改為「文字行＋轉換弧」，避免被讀成客服聊天；R1 雙對話框保留作比較）
  const GLYPHS = {
    lines: '<path d="M3.5 6.5h11M3.5 10h7.5M3.5 13.5h5"/><path d="M13.5 19.5c3.6 0 6.5-2.6 6.5-6.2 0-1.5-.5-2.9-1.4-4"/><path d="M16.4 9.6l2.3-.4.4 2.3"/>',
    bubbles: '<path d="M3.5 5.5h10.5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H8l-3.2 2.6v-2.6H3.5A1.5 1.5 0 0 1 2 13V7a1.5 1.5 0 0 1 1.5-1.5Z"/><path d="M17.5 9.5h2.5A1.5 1.5 0 0 1 21.5 11v5.5a1.5 1.5 0 0 1-1.5 1.5h-1v2.3L16.3 18H12a1.5 1.5 0 0 1-1.5-1.5v-.4"/>',
    menu: '<path d="M4 9h16M9 15h11"/>',
  };
  const svg = (inner, cls, vb = "0 0 24 24") => {
    const s = document.createElementNS(ns, "svg");
    s.setAttribute("viewBox", vb); s.setAttribute("aria-hidden", "true"); s.setAttribute("class", cls); s.innerHTML = inner; return s;
  };
  const glyph = () => svg(GLYPHS[state.glyph] || GLYPHS.lines, "yyle-glyph");

  const CSS = `
  .yyle-entry{position:relative;display:inline-flex;align-items:center;gap:6px;z-index:60}
  .yyle-btn{all:unset;box-sizing:border-box;position:relative;display:inline-flex;align-items:center;justify-content:center;gap:5px;min-width:44px;min-height:44px;margin:-12px -10px;padding:0 10px;color:#C8C4BE;cursor:pointer;transition:color .3s ease}
  .yyle-btn:hover,.yyle-btn[aria-expanded="true"]{color:#C49A5A}
  .yyle-btn:focus-visible{outline:1px solid #C49A5A;outline-offset:2px}
  .yyle-btn[aria-busy="true"]::after{content:"";position:absolute;left:12px;right:12px;bottom:8px;height:1px;background:linear-gradient(90deg,transparent,#C49A5A,transparent);background-size:200% 100%;animation:yyle-busy 1.1s linear infinite}
  @keyframes yyle-busy{from{background-position:100% 0}to{background-position:-100% 0}}
  .yyle-glyph{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.1;stroke-linecap:round;stroke-linejoin:round}
  .yyle-chev{width:7px;height:5px;fill:none;stroke:currentColor;stroke-width:1.1;opacity:.8;transition:transform .3s cubic-bezier(.16,1,.3,1)}
  .yyle-btn[aria-expanded="true"] .yyle-chev{transform:rotate(180deg)}
  .yyle-menu{display:none}
  /* V01：不透明品牌深色表面，無 backdrop-filter/玻璃 */
  .yyle-panel{position:absolute;top:calc(100% + 22px);inset-inline-end:-14px;width:252px;background:#0D0C0B;border-top:1px solid rgba(196,154,90,.35);
    padding:16px 0 8px;max-height:calc(100vh - 110px);overflow:auto;overscroll-behavior:contain;
    opacity:0;transform:translateY(-6px);visibility:hidden;transition:opacity .22s cubic-bezier(.16,1,.3,1),transform .22s cubic-bezier(.16,1,.3,1),visibility 0s .22s}
  .yyle-panel.is-open{opacity:1;transform:none;visibility:visible;transition-delay:0s}
  .yyle-panel,.yyle-drawer{scrollbar-width:thin;scrollbar-color:rgba(196,154,90,.4) transparent}
  .yyle-panel::-webkit-scrollbar,.yyle-drawer::-webkit-scrollbar{width:3px}
  .yyle-panel::-webkit-scrollbar-thumb,.yyle-drawer::-webkit-scrollbar-thumb{background:rgba(196,154,90,.4)}
  .yyle-panel::-webkit-scrollbar-track,.yyle-drawer::-webkit-scrollbar-track{background:transparent}
  .yyle-eyebrow{margin:0;padding:0 22px 10px;font:300 10px/1.2 var(--font-noto-sans-tc),system-ui,sans-serif;letter-spacing:.42em;color:rgba(196,154,90,.85)}
  .yyle-list{list-style:none;margin:0;padding:0}
  .yyle-opt{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;padding:0 22px;border-top:1px solid rgba(196,154,90,.10);
    color:#E8E4DC;font:300 14px/1.4 var(--font-noto-sans-tc),"Noto Sans","Noto Sans Arabic","Noto Sans KR",system-ui,sans-serif;letter-spacing:.05em;cursor:pointer;outline:none;transition:color .2s ease,background-color .2s ease}
  .yyle-opt:first-child{border-top:0}
  .yyle-opt:hover,.yyle-opt:focus-visible{color:#C49A5A;background:rgba(196,154,90,.06)}
  .yyle-opt:focus-visible{box-shadow:inset 2px 0 0 #C49A5A}
  [dir="rtl"] .yyle-opt:focus-visible{box-shadow:inset -2px 0 0 #C49A5A}
  .yyle-opt[aria-selected="true"]{color:#C49A5A}
  .yyle-opt[aria-busy="true"] .yyle-mark{opacity:1;animation:yyle-pulse 1s ease-in-out infinite}
  @keyframes yyle-pulse{50%{opacity:.25}}
  .yyle-mark{flex:none;width:5px;height:5px;transform:rotate(45deg);border:1px solid currentColor;opacity:0}
  .yyle-opt[aria-selected="true"] .yyle-mark{opacity:1;background:#C49A5A}
  .yyle-msg{display:none;margin:0 22px 10px;padding:10px 0;border-top:1px solid rgba(248,113,113,.35);font:300 12.5px/1.6 var(--font-noto-sans-tc),system-ui,sans-serif;letter-spacing:.04em;color:#F0EBE0}
  .yyle-msg.is-on{display:flex;align-items:center;justify-content:space-between;gap:12px}
  .yyle-msg::before{content:"";flex:none;width:5px;height:5px;border-radius:50%;background:#f87171}
  .yyle-msg span{flex:1}
  .yyle-retry{all:unset;box-sizing:border-box;min-height:44px;min-width:44px;text-align:center;padding:0 4px;color:#C49A5A;cursor:pointer;font:400 12.5px/1 var(--font-noto-sans-tc),system-ui,sans-serif;letter-spacing:.12em;text-decoration:underline;text-underline-offset:4px}
  .yyle-retry:focus-visible{outline:1px solid #C49A5A;outline-offset:2px}
  .yyle-status{position:absolute;top:calc(100% + 8px);inset-inline-end:0;white-space:nowrap;font:300 11px/1 var(--font-noto-sans-tc),system-ui,sans-serif;letter-spacing:.12em;color:#B8B3AD;opacity:0;transition:opacity .3s ease;pointer-events:none}
  .yyle-status.is-on{opacity:1}
  .yyle-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  .yyle-scrim{position:fixed;inset:0;background:rgba(4,3,3,.6);opacity:0;visibility:hidden;transition:opacity .25s ease,visibility 0s .25s;z-index:80}
  .yyle-scrim.is-open{opacity:1;visibility:visible;transition-delay:0s}

  /* —— A 手機底部面板（portal 到 body）—— */
  .yyle-panel.yyle-sheet{position:fixed;top:auto;bottom:0;inset-inline:0;width:auto;max-height:72vh;padding:10px 0 calc(14px + env(safe-area-inset-bottom));transform:translateY(16px);z-index:90}
  .yyle-panel.yyle-sheet.is-open{transform:none}
  .yyle-sheet::before{content:"";display:block;width:36px;height:1px;margin:4px auto 16px;background:rgba(196,154,90,.6)}
  .yyle-sheet .yyle-opt{min-height:50px;font-size:15px}

  /* —— B 索引側欄 —— */
  .yyle-drawer{position:fixed;top:0;bottom:0;inset-inline-end:0;width:min(440px,100vw);background:#0D0C0B;border-inline-start:1px solid rgba(196,154,90,.14);
    display:flex;flex-direction:column;padding:28px 0 calc(24px + env(safe-area-inset-bottom));z-index:90;overflow:auto;overscroll-behavior:contain;
    transform:translateX(100%);visibility:hidden;transition:transform .42s cubic-bezier(.16,1,.3,1),visibility 0s .42s}
  [dir="rtl"] .yyle-drawer{transform:translateX(-100%)}
  .yyle-drawer.is-open{transform:none;visibility:visible;transition-delay:0s}
  .yyle-dhead{display:flex;align-items:center;justify-content:space-between;padding-block:0;padding-inline:40px 32px;min-height:44px}
  .yyle-dhead .yyle-eyebrow{padding:0}
  .yyle-close{all:unset;box-sizing:border-box;width:44px;height:44px;display:grid;place-items:center;color:#B8B3AD;cursor:pointer}
  .yyle-close:hover{color:#C49A5A}.yyle-close:focus-visible{outline:1px solid #C49A5A}
  .yyle-close svg{width:14px;height:14px;stroke:currentColor;stroke-width:1.1;fill:none}
  .yyle-index{list-style:none;margin:36px 0 0;padding:0 40px}
  .yyle-index a{display:flex;align-items:baseline;gap:18px;min-height:52px;color:#F0EBE0;text-decoration:none;font:300 clamp(1.5rem,3.2vw,1.9rem)/1.3 var(--font-noto-serif-tc),serif;letter-spacing:.14em;transition:color .2s ease;outline:none}
  .yyle-index a:hover{color:#C49A5A}
  .yyle-index a:focus-visible{color:#C49A5A;box-shadow:0 1px 0 #C49A5A}
  .yyle-num{font:300 10px/1 var(--font-noto-sans-tc),system-ui,sans-serif;letter-spacing:.3em;color:rgba(196,154,90,.85);min-width:1.6em}
  .yyle-lsec{margin-top:auto;padding-top:28px;padding-inline:calc(40px + 1.6em + 18px) 40px}
  .yyle-lsec .yyle-eyebrow{padding:0 0 12px;display:flex;align-items:center;gap:10px}
  .yyle-lsec .yyle-eyebrow .yyle-glyph{width:14px;height:14px}
  .yyle-lsec .yyle-opt{padding:0;font-size:15px}
  .yyle-lsec .yyle-msg{margin-inline:0}
  @media ${MOBILE}{.yyle-index{padding:0 28px}.yyle-lsec{padding-inline:calc(28px + 1.6em + 18px) 28px;padding-top:24px}.yyle-dhead{padding-inline:28px 16px}}

  /* —— V02 混合（H）：手機收合原導覽，第一層保留「收藏」、語言入口、目錄 —— */
  @media ${MOBILE}{
    html.yyle-h-on [data-yyle-navlink]{display:none!important}
    html.yyle-h-on [data-yyle-host]{gap:10px!important}
    html.yyle-h-on .yyle-menu{display:inline-flex}
  }

  /* —— V02：RTL 品牌一致性（只在原型啟用時示範；正式修正屬 A 路線）—— */
  html.yyle-on[dir="rtl"] .hero-split > div:nth-child(2) > div:first-child{direction:ltr;unicode-bidi:isolate}
  @media (min-width:769px){html.yyle-on[dir="rtl"] .hero-split > div:nth-child(2) > div:first-child{justify-content:flex-end}}
  html.yyle-on[dir="rtl"] .hero-bg > div[style*="left: 2.6rem"]{left:auto!important;right:2.6rem!important}
  html.yyle-on[dir="rtl"] .hero-bg > nav[style*="right: 2.6rem"]{right:auto!important;left:2.6rem!important}

  /* —— 後台 Operate：視覺 32px、可點範圍 44px；說明置頂 —— */
  .yyle-admin{margin-inline-start:auto;margin-inline-end:4px;font:13px/1.2 system-ui,-apple-system,sans-serif}
  .yyle-admin .yyle-btn{margin:0;min-height:32px;min-width:0;gap:8px;padding:0 10px;color:#a3a3a3;border:1px solid #2a2a2a;border-radius:4px;background:#161616;font:13px/1 system-ui,sans-serif}
  .yyle-admin .yyle-btn::before{content:"";position:absolute;inset:-7px -1px}
  .yyle-admin .yyle-btn:hover,.yyle-admin .yyle-btn[aria-expanded="true"]{color:#e5e5e5;border-color:#3a3a3a}
  .yyle-admin .yyle-btn:focus-visible{outline:2px solid #c4a87a;outline-offset:2px}
  .yyle-admin .yyle-glyph{width:15px;height:15px}
  .yyle-admin .yyle-panel{top:calc(100% + 6px);inset-inline-end:0;width:300px;background:#141414;border:1px solid #2a2a2a;border-radius:6px;padding:6px 0;box-shadow:0 8px 24px rgba(0,0,0,.4)}
  .yyle-admin .yyle-eyebrow{font:12px/1.2 system-ui,sans-serif;letter-spacing:0;color:#a3a3a3;padding:6px 12px 4px}
  .yyle-admin .yyle-note{margin:0 0 6px;padding:0 12px 8px;border-bottom:1px solid #222;font:12px/1.5 system-ui,sans-serif;color:#a3a3a3}
  .yyle-admin .yyle-opt{min-height:44px;padding:0 12px;border-top:0;font:13px/1.3 system-ui,sans-serif;letter-spacing:0;color:#d4d4d4}
  .yyle-admin .yyle-opt:hover,.yyle-admin .yyle-opt:focus-visible{background:#1f1f1f;color:#fff;box-shadow:inset 2px 0 0 #c4a87a}
  .yyle-admin .yyle-opt[aria-selected="true"]{color:#c4a87a}
  .yyle-admin .yyle-mark{transform:none;border:0;width:auto;height:auto;opacity:0;background:none!important}
  .yyle-admin .yyle-opt[aria-selected="true"] .yyle-mark{opacity:1}
  .yyle-admin .yyle-mark::before{content:"✓";font-size:12px}
  .yyle-admin .yyle-msg{margin:0 12px 6px;color:#e5e5e5;font:12px/1.5 system-ui,sans-serif;letter-spacing:0}
  .yyle-admin .yyle-retry{color:#c4a87a;font:12px/1 system-ui,sans-serif;letter-spacing:0}
  .yyle-admin .yyle-status{color:#a3a3a3;font:12px/1 system-ui,sans-serif;letter-spacing:0;top:calc(100% + 6px)}

  /* —— V05 季節主題：只動受限環境光 slot；不加花瓣/裝飾物 —— */
  html.yy-theme-mothers .hero-bg{background:
      radial-gradient(ellipse 55% 45% at 74% 28%,rgba(236,206,198,.11) 0%,transparent 70%),
      radial-gradient(ellipse 40% 35% at 18% 78%,rgba(242,234,222,.07) 0%,transparent 70%),
      radial-gradient(ellipse at 50% 46%,rgba(196,154,90,.10) 0%,transparent 56%),
      radial-gradient(ellipse at center,transparent 54%,rgba(0,0,0,.6) 100%),#080706 !important}

  /* —— reduced-motion：轉場與循環動畫全部停用（V04 以 CSSOM＋強制類別驗證）—— */
  @media (prefers-reduced-motion:reduce){
    .yyle-panel,.yyle-drawer,.yyle-scrim,.yyle-chev,.yyle-status,.yyle-btn,.yyle-opt,.yyle-index a{transition:none!important}
    .yyle-btn[aria-busy="true"]::after,.yyle-opt[aria-busy="true"] .yyle-mark{animation:none!important}
  }
  html.yyle-force-rm .yyle-panel,html.yyle-force-rm .yyle-drawer,html.yyle-force-rm .yyle-scrim,html.yyle-force-rm .yyle-chev,html.yyle-force-rm .yyle-status,html.yyle-force-rm .yyle-btn,html.yyle-force-rm .yyle-opt,html.yyle-force-rm .yyle-index a{transition:none!important}
  html.yyle-force-rm .yyle-btn[aria-busy="true"]::after,html.yyle-force-rm .yyle-opt[aria-busy="true"] .yyle-mark{animation:none!important}`;

  const style = document.createElement("style"); style.id = "yyle-style"; style.textContent = CSS;
  document.head.appendChild(style); nodes.push(style);
  const addHtmlClass = (c) => { if (!html.classList.contains(c)) { html.classList.add(c); undo.push(() => html.classList.remove(c)); } };
  addHtmlClass("yyle-on");

  // —— 找真實頁面導覽 ——
  const isAdmin = location.pathname.startsWith("/admin");
  const findNav = () => {
    if (isAdmin) return [...document.querySelectorAll("nav")].find(n => /Admin/.test(n.textContent)) || null;
    const hero = document.querySelector("nav a.nav-link-hero"); if (hero) return hero.parentElement;
    const nav = [...document.querySelectorAll("nav")].find(n => n.querySelector('a[href="/works"]'));
    if (!nav) return null;
    return [...nav.querySelectorAll("div")].find(d => d.querySelector('a[href="/works"]')) || nav;
  };
  const host = findNav();
  const hostLinks = host ? (() => { const seen = new Set();
    return [...host.querySelectorAll("a[href]")].filter(a => { const h = a.getAttribute("href"); if (h === "/" || seen.has(h) || !a.textContent.trim()) return false; seen.add(h); return true; }); })() : [];

  let root, btn, menuBtn, panel, drawer, scrim, list, statusEl, live, msgEls = [], opener = null, inertRecs = [];

  // —— 列表：roving tabindex（V03）——
  const syncRoving = (ul, focusEl) => {
    const opts = [...ul.querySelectorAll(".yyle-opt")];
    const target = (focusEl && ul.contains(focusEl)) ? focusEl : (ul.querySelector('.yyle-opt[aria-selected="true"]') || opts[0]);
    opts.forEach(o => { o.tabIndex = o === target ? 0 : -1; });
  };
  const buildList = (labelId) => {
    const ul = document.createElement("ul");
    ul.className = "yyle-list"; ul.setAttribute("role", "listbox"); ul.setAttribute("aria-labelledby", labelId);
    REGISTRY.forEach(l => {
      const li = document.createElement("li");
      li.className = "yyle-opt"; li.setAttribute("role", "option"); li.tabIndex = -1; li.dataset.code = l.code;
      li.setAttribute("aria-selected", String(l.code === state.locale));
      const name = document.createElement("span"); name.textContent = l.endonym; name.lang = l.code; name.dir = l.dir;
      const mark = document.createElement("span"); mark.className = "yyle-mark"; mark.setAttribute("aria-hidden", "true");
      li.append(name, mark);
      on(li, "click", () => choose(l.code));
      ul.appendChild(li);
    });
    on(ul, "keydown", (e) => {
      const opts = [...ul.querySelectorAll(".yyle-opt")]; const i = opts.indexOf(document.activeElement);
      const move = (n) => { e.preventDefault(); const o = opts[(n + opts.length) % opts.length]; syncRoving(ul, o); o.focus(); o.scrollIntoView({ block: "nearest" }); };
      if (e.key === "ArrowDown") move(i + 1); else if (e.key === "ArrowUp") move(i - 1);
      else if (e.key === "Home") move(0); else if (e.key === "End") move(opts.length - 1);
      else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (i >= 0) choose(opts[i].dataset.code); }
    });
    return ul;
  };
  const buildMsg = () => {
    const m = document.createElement("div"); m.className = "yyle-msg"; m.setAttribute("role", "alert");
    const s = document.createElement("span");
    const r = document.createElement("button"); r.type = "button"; r.className = "yyle-retry";
    on(r, "click", () => { if (state.error) choose(state.error.code); });
    m.append(s, r); msgEls.push(m); return m;
  };

  const mount = () => {
    if (!host) { console.warn("[yyLangProto] 找不到導覽"); return false; }
    host.setAttribute("data-yyle-host", ""); undo.push(() => host.removeAttribute("data-yyle-host"));
    if (state.variant === "H" && !isAdmin) {
      addHtmlClass("yyle-h-on");
      hostLinks.forEach(a => { a.setAttribute("data-yyle-navlink", ""); undo.push(() => a.removeAttribute("data-yyle-navlink")); });
    }
    root = document.createElement("div");
    root.className = `yyle-entry yyle-v-${state.variant}` + (isAdmin ? " yyle-admin" : "");
    btn = document.createElement("button"); btn.type = "button"; btn.className = "yyle-btn"; btn.dataset.role = "lang";
    btn.setAttribute("aria-expanded", "false");
    btn.append(glyph());
    if (isAdmin) { const s = document.createElement("span"); s.className = "yyle-admin-label"; btn.append(s); }
    btn.append(svg('<path d="M1 1l4 4 4-4"/>', "yyle-chev", "0 0 10 6"));
    statusEl = document.createElement("span"); statusEl.className = "yyle-status"; statusEl.setAttribute("aria-hidden", "true");
    live = document.createElement("span"); live.className = "yyle-sr"; live.setAttribute("aria-live", "polite");
    root.append(btn);
    if (!isAdmin && state.variant === "H") {
      menuBtn = document.createElement("button"); menuBtn.type = "button"; menuBtn.className = "yyle-btn yyle-menu"; menuBtn.dataset.role = "menu";
      menuBtn.setAttribute("aria-haspopup", "dialog"); menuBtn.setAttribute("aria-expanded", "false"); menuBtn.setAttribute("aria-controls", "yyle-drawer");
      menuBtn.append(svg(GLYPHS.menu, "yyle-glyph"));
      root.append(menuBtn);
      on(menuBtn, "click", () => (state.open ? close() : open("menu")));
    }
    root.append(statusEl, live);

    scrim = document.createElement("div"); scrim.className = "yyle-scrim"; document.body.append(scrim); nodes.push(scrim);
    on(scrim, "click", () => close());
    // 背景隔離：側欄/底部面板開啟時，scrim 吞掉滾輪與觸控，避免 Lenis 捲動背景
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
    on(scrim, "wheel", swallow, { passive: false }); on(scrim, "touchmove", swallow, { passive: false });

    const wantPanel = isAdmin || state.variant !== "B";
    const wantDrawer = !isAdmin && state.variant !== "A";
    if (wantPanel) {
      panel = document.createElement("div"); panel.className = "yyle-panel"; panel.id = "yyle-panel"; panel.setAttribute("data-lenis-prevent", "");
      const h = document.createElement("p"); h.className = "yyle-eyebrow"; h.id = "yyle-heading-p";
      panel.append(h);
      if (isAdmin) { const n = document.createElement("p"); n.className = "yyle-note"; n.id = "yyle-note"; panel.append(n); }
      panel.append(buildMsg());
      list = buildList("yyle-heading-p");
      if (isAdmin) list.setAttribute("aria-describedby", "yyle-note");
      panel.append(list);
      root.append(panel); nodes.push(panel);
    }
    if (wantDrawer) {
      drawer = document.createElement("div"); drawer.className = "yyle-drawer"; drawer.id = "yyle-drawer"; drawer.setAttribute("data-lenis-prevent", "");
      drawer.setAttribute("role", "dialog"); drawer.setAttribute("aria-modal", "true"); drawer.setAttribute("aria-labelledby", "yyle-index-h");
      const head = document.createElement("div"); head.className = "yyle-dhead";
      const ih = document.createElement("p"); ih.className = "yyle-eyebrow"; ih.id = "yyle-index-h";
      const x = document.createElement("button"); x.type = "button"; x.className = "yyle-close";
      x.innerHTML = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M1 1l12 12M13 1L1 13"/></svg>';
      on(x, "click", () => close());
      head.append(ih, x);
      const idx = document.createElement("ol"); idx.className = "yyle-index";
      hostLinks.forEach((a0, i) => {
        const li = document.createElement("li"); const a = document.createElement("a"); a.href = a0.getAttribute("href");
        const n = document.createElement("span"); n.className = "yyle-num"; n.textContent = String(i + 1).padStart(2, "0"); n.setAttribute("aria-hidden", "true");
        const s = document.createElement("span"); s.textContent = a0.textContent.trim(); a.append(n, s); li.append(a); idx.append(li);
      });
      const sec = document.createElement("section"); sec.className = "yyle-lsec";
      const lh = document.createElement("p"); lh.className = "yyle-eyebrow"; lh.id = "yyle-heading-d"; lh.append(glyph(), document.createElement("span"));
      const dList = buildList("yyle-heading-d");
      sec.append(lh, buildMsg(), dList);
      drawer.append(head, idx, sec); document.body.append(drawer); nodes.push(drawer);
      drawer._list = dList;
      on(drawer, "keydown", (e) => { // V03：焦點圈在側欄內（含 roving 的單一 tab stop）
        if (e.key !== "Tab") return;
        const f = [...drawer.querySelectorAll('a[href],button,[tabindex="0"]')].filter(el => el.offsetParent !== null || el === document.activeElement);
        if (!f.length) return; const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      });
    }
    if (!list) list = drawer._list;

    const logout = isAdmin ? [...host.querySelectorAll("button")].pop() : null;
    if (logout) { const prev = logout.style.marginLeft; host.insertBefore(root, logout); logout.style.marginLeft = "0"; undo.push(() => { logout.style.marginLeft = prev; }); }
    else host.append(root);
    nodes.push(root);

    on(btn, "click", () => (state.open ? close() : open("lang")));
    on(btn, "keydown", (e) => { if (e.key === "ArrowDown" && !state.open) { e.preventDefault(); open("lang"); } });
    on(document, "keydown", (e) => { if (e.key === "Escape" && state.open) { e.preventDefault(); close(); } });
    on(document, "click", (e) => {
      if (!state.open || state.mode !== "panel") return;
      if (root.contains(e.target) || (panel && panel.contains(e.target))) return;
      close(false);
    });
    on(window, "offline", () => { if (state.pending) fail(state.pending, "offline"); });
    // X02：開啟中跨越 640px 斷點 → 關閉並把焦點還給入口（matchMedia 為主，resize 為後備）
    const mq = matchMedia(MOBILE);
    on(mq, "change", () => { if (state.open) close(true); });
    on(window, "resize", () => { if (state.open && state.mode !== modeFor(isMobile())) close(true); });
    applyText();
    return true;
  };

  const activeList = () => (state.mode === "drawer" ? drawer._list : (panel ? list : drawer._list));

  const applyText = () => {
    const label = isAdmin ? t("admin.lang.label") : t("lang.entry.label");
    btn.setAttribute("aria-label", label); btn.title = label;
    const al = btn.querySelector(".yyle-admin-label"); if (al) al.textContent = t("admin.lang.label");
    if (menuBtn) { menuBtn.setAttribute("aria-label", t("nav.menu.label")); menuBtn.title = t("nav.menu.label"); }
    const hp = document.getElementById("yyle-heading-p"); if (hp) hp.textContent = isAdmin ? t("admin.lang.label") : t("lang.panel.heading");
    const hd = document.getElementById("yyle-heading-d"); if (hd) hd.querySelector("span").textContent = t("lang.panel.heading");
    const ih = document.getElementById("yyle-index-h"); if (ih) ih.textContent = t("nav.index.heading");
    const x = drawer && drawer.querySelector(".yyle-close"); if (x) x.setAttribute("aria-label", t("nav.close"));
    const n = document.getElementById("yyle-note"); if (n) n.textContent = t("admin.lang.note");
    document.querySelectorAll(".yyle-list .yyle-opt").forEach(o => {
      o.setAttribute("aria-selected", String(o.dataset.code === state.locale));
      if (o.dataset.code === state.pending) o.setAttribute("aria-busy", "true"); else o.removeAttribute("aria-busy");
    });
    msgEls.forEach(m => {
      m.classList.toggle("is-on", !!state.error);
      if (state.error) { m.querySelector("span").textContent = t(state.error.kind === "offline" ? "lang.offline" : "lang.failed"); m.querySelector(".yyle-retry").textContent = t("lang.retry"); }
    });
    if (state.pending) btn.setAttribute("aria-busy", "true"); else btn.removeAttribute("aria-busy");
    document.querySelectorAll(".yyle-list").forEach(ul => syncRoving(ul, document.activeElement));
  };

  // —— 模態行為（V03）：inert 背景、鎖捲動 ——
  const setModal = (onOff) => {
    if (onOff) {
      // 只保留「目前開啟的表面」與 scrim；不可因為另一個（未使用的）表面藏在頁面裡就放過整個頁面容器
      const surface = state.mode === "drawer" ? drawer : panel;
      [...document.body.children].forEach(el => { if (el !== surface && el !== scrim && el.tagName !== "SCRIPT" && el.tagName !== "STYLE" && !el.inert) { el.inert = true; inertRecs.push(el); } });
      html.style.overflow = "hidden";
    } else {
      inertRecs.forEach(el => { el.inert = false; }); inertRecs = [];
      html.style.overflow = ORIGINAL.overflow;
    }
  };

  const modeFor = (mobile) => isAdmin ? "panel"
      : state.variant === "A" ? (mobile ? "sheet" : "panel")
      : state.variant === "B" ? "drawer"
      : (mobile ? "drawer" : "panel");
  const open = (from = "lang") => {
    if (state.open) close(false); // 重複開啟：先收掉目前表面，避免兩個表面同時開
    const mode = modeFor(isMobile());
    state.open = true; state.mode = mode; opener = from === "menu" ? menuBtn : btn;
    [btn, menuBtn].filter(Boolean).forEach(b => b.setAttribute("aria-expanded", String(b === opener)));
    btn.setAttribute("aria-haspopup", mode === "drawer" ? "dialog" : "listbox");
    btn.setAttribute("aria-controls", mode === "drawer" ? "yyle-drawer" : "yyle-panel");
    if (panel && !isAdmin) {
      panel.classList.toggle("yyle-sheet", mode === "sheet");
      if (mode === "sheet") { panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "true"); panel.setAttribute("aria-labelledby", "yyle-heading-p"); if (panel.parentNode !== document.body) document.body.append(panel); }
      else { panel.removeAttribute("role"); panel.removeAttribute("aria-modal"); panel.removeAttribute("aria-labelledby"); if (panel.parentNode !== root) root.append(panel); }
    }
    const surface = mode === "drawer" ? drawer : panel;
    surface.classList.add("is-open");
    if (mode !== "panel") { scrim.classList.add("is-open"); setModal(true); }
    applyText();
    const l = activeList();
    const cur = l.querySelector('.yyle-opt[aria-selected="true"]') || l.querySelector(".yyle-opt");
    const target = (mode === "drawer" && from === "menu") ? drawer.querySelector(".yyle-index a") || cur : cur;
    clearTimeout(focusTimer);
    focusTimer = setTimeout(() => {
      focusTimer = null; if (!state.open) return; // 快速開關：已關閉就不再搶焦點
      if (target === cur && cur) { cur.scrollIntoView({ block: "nearest" }); } // V01：開啟即定位目前語言
      target && target.focus({ preventScroll: target !== cur });
    }, 30); timers.push(focusTimer);
  };
  let focusTimer = null;
  const close = (restore = true) => {
    if (!state.open) return;
    clearTimeout(focusTimer); focusTimer = null;
    // X02：關閉即取消未完成的語言切換，不會在面板關閉後突然換語言
    if (inflight) { inflight.abort(); inflight = null; }
    if (state.pending) { state.pending = null; applyText(); live.textContent = ""; }
    const wasModal = state.mode !== "panel";
    state.open = false;
    [btn, menuBtn].filter(Boolean).forEach(b => b.setAttribute("aria-expanded", "false"));
    [panel, drawer].filter(Boolean).forEach(s => s.classList.remove("is-open"));
    scrim.classList.remove("is-open");
    if (wasModal) setModal(false);
    state.mode = null;
    if (restore) (opener || btn).focus({ preventScroll: true });
  };

  // —— V04：語言包載入狀態機（原子切換、可中止、失敗保留原語言、離線、重試）——
  const announce = (msg) => {
    live.textContent = ""; timers.push(setTimeout(() => { live.textContent = msg; }, 20));
    statusEl.textContent = msg; statusEl.classList.add("is-on");
    timers.push(setTimeout(() => statusEl.classList.remove("is-on"), 2600));
  };
  const fail = (code, kind) => {
    if (inflight) { inflight.abort(); inflight = null; }
    state.pending = null; state.error = { code, kind };
    applyText(); live.textContent = t(kind === "offline" ? "lang.offline" : "lang.failed");
    // 錯誤訊息必須可見：捲到目前開啟表面內的訊息（不要被「定位目前語言」推出視窗）
    const surface = state.mode === "drawer" ? drawer : panel;
    const m = surface && surface.querySelector(".yyle-msg.is-on"); if (m) m.scrollIntoView({ block: "nearest" });
  };
  const apply = (code) => {
    const l = REGISTRY.find(x => x.code === code);
    state.locale = code; state.pending = null; state.error = null;
    html.lang = code; html.dir = l.dir;
    applyText(); close(); announce(`${l.endonym} · ${t("lang.applied")}`);
  };
  const choose = async (code) => {
    const l = REGISTRY.find(x => x.code === code); if (!l) return; // 未公開語系不可選
    if (code === state.locale && !state.pending) { state.error = null; applyText(); close(); return; }
    if (inflight) inflight.abort(); // 連點：只有最後一次生效
    state.error = null;
    if (state.packMode === "offline" || navigator.onLine === false) { fail(code, "offline"); return; }
    state.pending = code; applyText(); live.textContent = `${l.endonym} · ${t("lang.loading")}`;
    const ac = new AbortController(); inflight = ac;
    try {
      const r = await fetch(`${PACK_BASE}/proto/pack/${encodeURIComponent(code)}?mode=${encodeURIComponent(state.packMode)}`, { signal: ac.signal, cache: "no-store" });
      if (ac.signal.aborted || inflight !== ac) return;
      if (!r.ok) throw new Error(`pack ${r.status}`);
      const pack = await r.json();
      if (ac.signal.aborted || inflight !== ac) return;
      if (pack.locale !== code || !pack.version || !pack.hash) throw new Error("pack manifest invalid");
      inflight = null; state.lastPack = pack; apply(code);
    } catch (err) {
      if (ac.signal.aborted) return; // 被後一次點擊取代，或面板關閉時已取消
      inflight = null; fail(code, "failed");
    }
  };

  const applyTheme = () => {
    if (state.theme === "mothers-day") addHtmlClass("yy-theme-mothers");
    else html.classList.remove("yy-theme-mothers");
  };

  const destroy = ({ keepSource = false } = {}) => {
    if (inflight) { inflight.abort(); inflight = null; }
    timers.forEach(clearTimeout); timers = [];
    if (state.open) close(false);
    inertRecs.forEach(el => { el.inert = false; }); inertRecs = [];
    listeners.forEach(([el, ev, fn, opt]) => el.removeEventListener(ev, fn, opt));
    nodes.forEach(n => n.remove());
    undo.reverse().forEach(f => f());
    html.classList.remove("yy-theme-mothers", "yyle-force-rm");
    ORIGINAL.lang == null ? html.removeAttribute("lang") : html.setAttribute("lang", ORIGINAL.lang);
    ORIGINAL.dir == null ? html.removeAttribute("dir") : html.setAttribute("dir", ORIGINAL.dir);
    html.style.overflow = ORIGINAL.overflow;
    if (!keepSource) { const s = document.getElementById("yyle-proto-src"); if (s) s.remove(); }
    delete window.__yyLangProto;
  };

  if (!mount()) return;
  applyTheme();
  { const l0 = REGISTRY.find(x => x.code === state.locale); if (l0 && l0.code !== "zh-TW") { html.lang = l0.code; html.dir = l0.dir; } }

  window.__yyLangProto = {
    get state() { const { lastPack, ...s } = state; return { ...s, lastPack }; },
    open, close, choose, destroy,
    set(opts = {}) {
      const remount = (opts.variant && opts.variant !== state.variant) || (opts.glyph && opts.glyph !== state.glyph);
      if (remount) {
        const keep = { ...state, ...opts }; ["open", "mode", "pending", "error", "lastPack"].forEach(k => delete keep[k]);
        destroy({ keepSource: true });
        const s = document.getElementById("yyle-proto-src"); if (s) { window.__yyLangProtoInit = keep; (0, eval)(s.textContent); }
        return;
      }
      if (opts.packMode) state.packMode = opts.packMode;
      if (opts.theme) { state.theme = opts.theme; applyTheme(); }
      if (opts.locale) return choose(opts.locale);
    },
  };
})();
