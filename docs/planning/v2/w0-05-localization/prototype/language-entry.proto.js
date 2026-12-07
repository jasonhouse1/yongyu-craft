/* W0-05 語言入口高擬真原型（隔離注入器）
 * - 只在本機瀏覽器注入到「真實執行中的網站頁面」上取證；不修改任何正式 layout/導覽/共享元件/globals.css。
 * - 用法：在本機頁面執行本檔內容，之後以 window.__yyLangProto.set({...}) 切換：
 *     variant: "A"（編輯式導覽入口＋單欄目錄）| "B"（導覽側欄/索引內的語言區）
 *     theme:   "default" | "mothers-day"（只動受限的環境光 slot，入口本身必須完全不變）
 *     locale:  任一已公開語系代碼（選 ar 會示範整頁 dir=rtl）
 * - 閉合態一律中立圖形；展開後才由 registry 列出語言自稱。未公開語系不列出。
 * - 控制項自身文案走 key-first 字典（示範 zh-TW/en/ja-JP/ar，其餘回退 en）；翻譯為原型示意、未經人工審核。
 */
(() => {
  if (window.__yyLangProto) { window.__yyLangProto.destroy(); }

  // —— registry（與 fixtures/locale-registry.fixtures.json 同序：亞洲優先；只列公開語系）——
  const REGISTRY = [
    ["zh-TW", "繁體中文", "ltr"], ["zh-CN", "简体中文", "ltr"], ["zh-HK", "繁體中文（香港）", "ltr"],
    ["ja-JP", "日本語", "ltr"], ["ko-KR", "한국어", "ltr"], ["vi-VN", "Tiếng Việt", "ltr"],
    ["ms-MY", "Bahasa Melayu", "ltr"], ["en", "English", "ltr"], ["fr", "Français", "ltr"],
    ["de", "Deutsch", "ltr"], ["ar", "العربية", "rtl"],
  ].map(([code, endonym, dir]) => ({ code, endonym, dir }));

  // —— 控制項自身文案（key-first；缺譯回退 en，絕不露 key）——
  const DICT = {
    "zh-TW": { "lang.entry.label": "切換語言", "lang.panel.heading": "語言", "nav.index.heading": "目錄",
      "lang.applied": "已套用", "admin.lang.label": "介面語言", "admin.lang.note": "只變更後台介面；內容編輯語言與客戶通知語言另行設定。", "nav.close": "關閉" },
    "en": { "lang.entry.label": "Change language", "lang.panel.heading": "Language", "nav.index.heading": "Index",
      "lang.applied": "Applied", "admin.lang.label": "Interface language", "admin.lang.note": "Changes the admin interface only. Content-editing and customer-notification languages are set separately.", "nav.close": "Close" },
    "ja-JP": { "lang.entry.label": "言語を切り替える", "lang.panel.heading": "言語", "nav.index.heading": "目次", "lang.applied": "適用しました", "nav.close": "閉じる" },
    "ar": { "lang.entry.label": "تغيير اللغة", "lang.panel.heading": "اللغة", "nav.index.heading": "الفهرس", "lang.applied": "تم التطبيق", "nav.close": "إغلاق" },
  };
  const t = (key) => (DICT[state.locale] && DICT[state.locale][key]) || DICT.en[key];

  const state = Object.assign({ variant: "A", theme: "default", locale: "zh-TW" }, window.__yyLangProtoInit || {}, { open: false });
  delete window.__yyLangProtoInit;
  const ns = "http://www.w3.org/2000/svg";
  const nodes = [];
  const listeners = [];
  const on = (el, ev, fn, opt) => { el.addEventListener(ev, fn, opt); listeners.push([el, ev, fn, opt]); };

  // 中立圖示：兩個疊合的細線對話框（無字母、無地球、無國旗）
  const glyph = () => {
    const s = document.createElementNS(ns, "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); s.setAttribute("class", "yyle-glyph");
    s.innerHTML = '<path d="M3.5 5.5h10.5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H8l-3.2 2.6v-2.6H3.5A1.5 1.5 0 0 1 2 13V7a1.5 1.5 0 0 1 1.5-1.5Z"/>'
      + '<path d="M17.5 9.5h2.5A1.5 1.5 0 0 1 21.5 11v5.5a1.5 1.5 0 0 1-1.5 1.5h-1v2.3L16.3 18H12a1.5 1.5 0 0 1-1.5-1.5v-.4"/>';
    return s;
  };
  const chevron = () => {
    const s = document.createElementNS(ns, "svg");
    s.setAttribute("viewBox", "0 0 10 6"); s.setAttribute("aria-hidden", "true"); s.setAttribute("class", "yyle-chev");
    s.innerHTML = '<path d="M1 1l4 4 4-4"/>';
    return s;
  };

  const CSS = `
  .yyle-entry{position:relative;display:inline-flex;align-items:center;margin-inline-start:0;z-index:60}
  .yyle-btn{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:5px;min-width:44px;min-height:44px;margin:-12px -10px;padding:0 10px;color:#C8C4BE;cursor:pointer;transition:color .3s ease}
  .yyle-btn:hover,.yyle-btn[aria-expanded="true"]{color:#C49A5A}
  .yyle-btn:focus-visible{outline:1px solid #C49A5A;outline-offset:2px}
  .yyle-glyph{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.1;stroke-linejoin:round}
  .yyle-chev{width:7px;height:5px;fill:none;stroke:currentColor;stroke-width:1.1;opacity:.8;transition:transform .3s cubic-bezier(.16,1,.3,1)}
  .yyle-btn[aria-expanded="true"] .yyle-chev{transform:rotate(180deg)}
  .yyle-panel{position:absolute;top:calc(100% + 22px);inset-inline-end:-14px;width:252px;background:rgba(8,7,6,.95);
    -webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);border-top:1px solid rgba(196,154,90,.35);padding:16px 0 8px;max-height:calc(100vh - 110px);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:rgba(196,154,90,.35) transparent;
    opacity:0;transform:translateY(-6px);visibility:hidden;transition:opacity .22s cubic-bezier(.16,1,.3,1),transform .22s cubic-bezier(.16,1,.3,1),visibility 0s .22s}
  .yyle-panel.is-open{opacity:1;transform:none;visibility:visible;transition-delay:0s}
  .yyle-eyebrow{margin:0;padding:0 22px 10px;font:300 10px/1.2 var(--font-noto-sans-tc),system-ui,sans-serif;letter-spacing:.42em;color:rgba(196,154,90,.85)}
  .yyle-list{list-style:none;margin:0;padding:0}
  .yyle-opt{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;padding:0 22px;border-top:1px solid rgba(196,154,90,.10);
    color:#E8E4DC;font:300 14px/1.4 var(--font-noto-sans-tc),"Noto Sans","Noto Sans Arabic","Noto Sans KR",system-ui,sans-serif;letter-spacing:.05em;cursor:pointer;outline:none;transition:color .2s ease,background-color .2s ease}
  .yyle-opt:first-child{border-top:0}
  .yyle-opt:hover,.yyle-opt:focus-visible{color:#C49A5A;background:rgba(196,154,90,.05)}
  .yyle-opt:focus-visible{box-shadow:inset 2px 0 0 #C49A5A}
  .yyle-opt[aria-selected="true"]{color:#C49A5A}
  .yyle-mark{flex:none;width:5px;height:5px;transform:rotate(45deg);border:1px solid currentColor;opacity:0}
  .yyle-opt[aria-selected="true"] .yyle-mark{opacity:1;background:#C49A5A}
  .yyle-status{position:absolute;top:calc(100% + 8px);inset-inline-end:0;white-space:nowrap;font:300 11px/1 var(--font-noto-sans-tc),system-ui,sans-serif;letter-spacing:.12em;color:#B8B3AD;opacity:0;transition:opacity .3s ease;pointer-events:none}
  .yyle-status.is-on{opacity:1}
  .yyle-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  .yyle-scrim{position:fixed;inset:0;background:rgba(4,3,3,.55);opacity:0;visibility:hidden;transition:opacity .25s ease,visibility 0s .25s;z-index:80}
  .yyle-scrim.is-open{opacity:1;visibility:visible;transition-delay:0s}

  /* —— A：手機改為單手可及的底部面板 —— */
  @media (max-width:640px){
    .yyle-entry{margin-inline-start:0}
    .yyle-panel.yyle-sheet{position:fixed;top:auto;bottom:0;inset-inline:0;width:auto;max-height:72vh;overflow:auto;padding:10px 0 calc(14px + env(safe-area-inset-bottom));transform:translateY(16px);z-index:90}
    .yyle-panel.yyle-sheet.is-open{transform:none}
    .yyle-sheet::before{content:"";display:block;width:36px;height:1px;margin:4px auto 16px;background:rgba(196,154,90,.6)}
    .yyle-sheet .yyle-opt{min-height:50px;font-size:15px}
  }

  /* —— B：導覽側欄／不對稱索引，語言為索引中的一節 —— */
  .yyle-drawer{position:fixed;top:0;bottom:0;inset-inline-end:0;width:min(440px,100vw);background:#0D0C0B;border-inline-start:1px solid rgba(196,154,90,.14);
    display:flex;flex-direction:column;padding:28px 0 calc(24px + env(safe-area-inset-bottom));z-index:90;overflow:auto;
    transform:translateX(100%);visibility:hidden;transition:transform .42s cubic-bezier(.16,1,.3,1),visibility 0s .42s}
  [dir="rtl"] .yyle-drawer{transform:translateX(-100%)}
  .yyle-drawer.is-open{transform:none;visibility:visible;transition-delay:0s}
  .yyle-dhead{display:flex;align-items:center;justify-content:space-between;padding:0 32px 0 40px;min-height:44px}
  .yyle-dhead .yyle-eyebrow{padding:0}
  .yyle-close{all:unset;box-sizing:border-box;width:44px;height:44px;display:grid;place-items:center;color:#B8B3AD;cursor:pointer}
  .yyle-close:hover{color:#C49A5A}.yyle-close:focus-visible{outline:1px solid #C49A5A}
  .yyle-close svg{width:14px;height:14px;stroke:currentColor;stroke-width:1.1;fill:none}
  .yyle-index{list-style:none;margin:36px 0 0;padding:0 40px}
  .yyle-index a{display:flex;align-items:baseline;gap:18px;min-height:52px;color:#F0EBE0;text-decoration:none;font:300 clamp(1.5rem,3.2vw,1.9rem)/1.3 var(--font-noto-serif-tc),serif;letter-spacing:.14em;transition:color .2s ease}
  .yyle-index a:hover,.yyle-index a:focus-visible{color:#C49A5A;outline:none}
  .yyle-num{font:300 10px/1 var(--font-noto-sans-tc),system-ui,sans-serif;letter-spacing:.3em;color:rgba(196,154,90,.85);min-width:1.6em}
  .yyle-lsec{margin-top:auto;padding:28px 40px 0 calc(40px + 1.6em + 18px)}
  .yyle-lsec .yyle-eyebrow{padding:0 0 12px;display:flex;align-items:center;gap:10px}
  .yyle-lsec .yyle-eyebrow .yyle-glyph{width:14px;height:14px}
  .yyle-lsec .yyle-opt{padding:0;font-size:15px}
  @media (max-width:640px){.yyle-index{padding:0 28px}.yyle-lsec{padding:24px 28px 0 calc(28px + 1.6em + 18px)}.yyle-dhead{padding:0 16px 0 28px}}

  /* —— 後台 Operate：原生工具列密度、system-ui、無裝飾 —— */
  .yyle-admin{position:relative;margin-inline-start:auto;margin-inline-end:4px;font:13px/1.2 system-ui,-apple-system,sans-serif}
  .yyle-admin .yyle-btn{margin:0;min-height:32px;min-width:0;gap:8px;padding:0 10px;color:#a3a3a3;border:1px solid #2a2a2a;border-radius:4px;background:#161616;font:13px/1 system-ui,sans-serif}
  .yyle-admin .yyle-btn:hover,.yyle-admin .yyle-btn[aria-expanded="true"]{color:#e5e5e5;border-color:#3a3a3a}
  .yyle-admin .yyle-btn:focus-visible{outline:2px solid #c4a87a;outline-offset:2px}
  .yyle-admin .yyle-glyph{width:15px;height:15px}
  .yyle-admin .yyle-panel{top:calc(100% + 6px);inset-inline-end:0;width:280px;background:#141414;border:1px solid #2a2a2a;border-radius:6px;padding:6px 0;backdrop-filter:none;box-shadow:0 8px 24px rgba(0,0,0,.4)}
  .yyle-admin .yyle-eyebrow{font:12px/1.2 system-ui,sans-serif;letter-spacing:0;color:#8a8a8a;padding:6px 12px 6px}
  .yyle-admin .yyle-opt{min-height:34px;padding:0 12px;border-top:0;font:13px/1.3 system-ui,sans-serif;letter-spacing:0;color:#d4d4d4}
  .yyle-admin .yyle-opt:hover,.yyle-admin .yyle-opt:focus-visible{background:#1f1f1f;color:#fff;box-shadow:none}
  .yyle-admin .yyle-opt[aria-selected="true"]{color:#c4a87a}
  .yyle-admin .yyle-mark{transform:none;border:0;width:auto;height:auto;opacity:0;background:none!important}
  .yyle-admin .yyle-opt[aria-selected="true"] .yyle-mark{opacity:1}
  .yyle-admin .yyle-mark::before{content:"✓";font-size:12px}
  .yyle-admin .yyle-note{margin:4px 0 0;padding:8px 12px 4px;border-top:1px solid #222;font:12px/1.5 system-ui,sans-serif;color:#8f8f8f}
  .yyle-admin .yyle-status{color:#9a9a9a;font:12px/1 system-ui,sans-serif;letter-spacing:0;top:calc(100% + 6px)}

  /* —— 季節主題：只動受限環境光 slot（首頁 hero 背景）；入口、品牌金、字體、商品圖不受影響 —— */
  html.yy-theme-mothers .hero-bg{background:
      radial-gradient(ellipse 55% 45% at 74% 28%,rgba(236,206,198,.11) 0%,transparent 70%),
      radial-gradient(ellipse 40% 35% at 18% 78%,rgba(242,234,222,.07) 0%,transparent 70%),
      radial-gradient(ellipse at 50% 46%,rgba(196,154,90,.10) 0%,transparent 56%),
      radial-gradient(ellipse at center,transparent 54%,rgba(0,0,0,.6) 100%),#080706 !important}
  .yyle-petals{position:absolute;inset:0;pointer-events:none;z-index:1;opacity:0;transition:opacity .6s ease}
  html.yy-theme-mothers .yyle-petals{opacity:1}
  .yyle-petals path{fill:none;stroke:rgba(236,214,204,.20);stroke-width:.8}

  @media (prefers-reduced-motion:reduce){
    .yyle-panel,.yyle-drawer,.yyle-scrim,.yyle-chev,.yyle-status,.yyle-btn,.yyle-opt,.yyle-petals{transition:none!important}
  }`;

  const style = document.createElement("style"); style.id = "yyle-style"; style.textContent = CSS;
  document.head.appendChild(style); nodes.push(style);

  // —— 找真實頁面的導覽 ——
  const isAdmin = location.pathname.startsWith("/admin");
  const findNav = () => {
    if (isAdmin) return [...document.querySelectorAll("nav")].find(n => /Admin/.test(n.textContent)) || null;
    const hero = document.querySelector("nav a.nav-link-hero"); if (hero) return hero.parentElement;
    const nav = [...document.querySelectorAll("nav")].find(n => n.querySelector('a[href="/works"]'));
    if (!nav) return null;
    return [...nav.querySelectorAll("div")].find(d => d.querySelector('a[href="/works"]')) || nav;
  };
  const navLinks = () => {
    const host = findNav(); if (!host) return [];
    const seen = new Set();
    return [...host.querySelectorAll("a[href]")].filter(a => a.getAttribute("href") !== "/" && !seen.has(a.getAttribute("href")) && seen.add(a.getAttribute("href")))
      .map(a => ({ href: a.getAttribute("href"), label: a.textContent.trim() })).filter(x => x.label);
  };

  let root, btn, panel, list, statusEl, live, drawer, scrim, opener, petals;

  const buildList = (labelId) => {
    const ul = document.createElement("ul");
    ul.className = "yyle-list"; ul.setAttribute("role", "listbox"); ul.setAttribute("aria-labelledby", labelId);
    REGISTRY.forEach(l => {
      const li = document.createElement("li");
      li.className = "yyle-opt"; li.setAttribute("role", "option"); li.tabIndex = -1;
      li.dataset.code = l.code;
      li.setAttribute("aria-selected", String(l.code === state.locale));
      const name = document.createElement("span"); name.textContent = l.endonym; name.lang = l.code; name.dir = l.dir;
      const mark = document.createElement("span"); mark.className = "yyle-mark"; mark.setAttribute("aria-hidden", "true");
      li.append(name, mark);
      on(li, "click", () => choose(l.code));
      ul.appendChild(li);
    });
    on(ul, "keydown", (e) => {
      const opts = [...ul.querySelectorAll(".yyle-opt")]; const i = opts.indexOf(document.activeElement);
      const move = (n) => { e.preventDefault(); opts[(n + opts.length) % opts.length].focus(); };
      if (e.key === "ArrowDown") move(i + 1); else if (e.key === "ArrowUp") move(i - 1);
      else if (e.key === "Home") move(0); else if (e.key === "End") move(opts.length - 1);
      else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (i >= 0) choose(opts[i].dataset.code); }
    });
    return ul;
  };

  const mount = () => {
    const host = findNav(); if (!host) { console.warn("[yyLangProto] 找不到導覽"); return; }
    root = document.createElement("div");
    root.className = `yyle-entry yyle-v-${state.variant}` + (isAdmin ? " yyle-admin" : "");
    btn = document.createElement("button"); btn.type = "button"; btn.className = "yyle-btn";
    btn.setAttribute("aria-haspopup", isAdmin || state.variant === "A" ? "listbox" : "dialog");
    btn.setAttribute("aria-expanded", "false");
    btn.append(glyph());
    if (isAdmin) { const s = document.createElement("span"); s.className = "yyle-admin-label"; btn.append(s); }
    btn.append(chevron());
    statusEl = document.createElement("span"); statusEl.className = "yyle-status"; statusEl.setAttribute("aria-hidden", "true");
    live = document.createElement("span"); live.className = "yyle-sr"; live.setAttribute("aria-live", "polite");
    root.append(btn, statusEl, live);

    if (isAdmin || state.variant === "A") {
      panel = document.createElement("div"); panel.className = "yyle-panel"; panel.id = "yyle-panel";
      const h = document.createElement("p"); h.className = "yyle-eyebrow"; h.id = "yyle-heading";
      list = buildList("yyle-heading");
      panel.append(h, list);
      if (isAdmin) { const n = document.createElement("p"); n.className = "yyle-note"; panel.append(n); }
      btn.setAttribute("aria-controls", panel.id);
      root.append(panel); nodes.push(panel);
      scrim = document.createElement("div"); scrim.className = "yyle-scrim"; document.body.append(scrim); nodes.push(scrim);
      on(scrim, "click", () => close());
    } else {
      // B：抽屜索引＝頁面真實導覽連結＋語言一節
      scrim = document.createElement("div"); scrim.className = "yyle-scrim"; document.body.append(scrim); nodes.push(scrim);
      drawer = document.createElement("div"); drawer.className = "yyle-drawer"; drawer.id = "yyle-drawer";
      drawer.setAttribute("role", "dialog"); drawer.setAttribute("aria-modal", "true"); drawer.setAttribute("aria-labelledby", "yyle-index-h");
      const head = document.createElement("div"); head.className = "yyle-dhead";
      const ih = document.createElement("p"); ih.className = "yyle-eyebrow"; ih.id = "yyle-index-h";
      const x = document.createElement("button"); x.type = "button"; x.className = "yyle-close";
      x.innerHTML = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M1 1l12 12M13 1L1 13"/></svg>';
      on(x, "click", () => close());
      head.append(ih, x);
      const idx = document.createElement("ol"); idx.className = "yyle-index";
      navLinks().forEach((l, i) => {
        const li = document.createElement("li"); const a = document.createElement("a"); a.href = l.href;
        const n = document.createElement("span"); n.className = "yyle-num"; n.textContent = String(i + 1).padStart(2, "0"); n.setAttribute("aria-hidden", "true");
        const s = document.createElement("span"); s.textContent = l.label; a.append(n, s); li.append(a); idx.append(li);
      });
      const sec = document.createElement("section"); sec.className = "yyle-lsec";
      const lh = document.createElement("p"); lh.className = "yyle-eyebrow"; lh.id = "yyle-heading"; lh.append(glyph(), document.createElement("span"));
      list = buildList("yyle-heading");
      sec.append(lh, list);
      drawer.append(head, idx, sec); document.body.append(drawer); nodes.push(drawer);
      btn.setAttribute("aria-controls", drawer.id);
      on(scrim, "click", () => close());
      on(drawer, "keydown", (e) => { // 焦點圈在抽屜內
        if (e.key !== "Tab") return;
        const f = [...drawer.querySelectorAll('a,button,[tabindex="0"],.yyle-opt[aria-selected="true"]')];
        if (!f.length) return; const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      });
    }
    const logout = isAdmin ? [...host.querySelectorAll("button")].pop() : null; // 後台：放在帳戶/登出旁
    if (logout) { host.insertBefore(root, logout); logout.style.marginLeft = "0"; } else host.append(root);
    nodes.push(root);
    on(btn, "click", () => (state.open ? close() : open()));
    on(btn, "keydown", (e) => { if (e.key === "ArrowDown" && !state.open) { e.preventDefault(); open(); } });
    on(document, "keydown", (e) => { if (e.key === "Escape" && state.open) { e.preventDefault(); close(); } });
    on(document, "click", (e) => { if (state.open && panel && !root.contains(e.target) && !panel.contains(e.target) && !(scrim && scrim.contains(e.target))) close(); });
    applyText();
  };

  const applyText = () => {
    btn.setAttribute("aria-label", isAdmin ? `${t("admin.lang.label") || t("lang.entry.label")}` : t("lang.entry.label"));
    btn.title = btn.getAttribute("aria-label");
    const al = btn.querySelector(".yyle-admin-label"); if (al) al.textContent = t("admin.lang.label");
    const h = document.getElementById("yyle-heading");
    if (h) (h.querySelector("span") || h).textContent = isAdmin ? t("admin.lang.label") : t("lang.panel.heading");
    const ih = document.getElementById("yyle-index-h"); if (ih) ih.textContent = t("nav.index.heading");
    const x = drawer && drawer.querySelector(".yyle-close"); if (x) x.setAttribute("aria-label", t("nav.close"));
    const n = panel && panel.querySelector(".yyle-note"); if (n) n.textContent = t("admin.lang.note");
    list.querySelectorAll(".yyle-opt").forEach(o => o.setAttribute("aria-selected", String(o.dataset.code === state.locale)));
  };

  const open = () => {
    state.open = true; opener = document.activeElement; btn.setAttribute("aria-expanded", "true");
    // 手機底部面板必須 portal 到 body：導覽列的 backdrop-filter 會成為 fixed 的定位容器（實機發現）
    if (panel && !isAdmin) {
      const sheet = state.variant === "A" && matchMedia("(max-width:640px)").matches;
      panel.classList.toggle("yyle-sheet", sheet);
      if (sheet && panel.parentNode !== document.body) document.body.append(panel);
      if (!sheet && panel.parentNode !== root) root.append(panel);
    }
    (panel || drawer).classList.add("is-open"); if (scrim && (state.variant === "B" || matchMedia("(max-width:640px)").matches) && !isAdmin) scrim.classList.add("is-open");
    const cur = list.querySelector('.yyle-opt[aria-selected="true"]') || list.querySelector(".yyle-opt");
    setTimeout(() => cur && cur.focus({ preventScroll: true }), 30);
  };
  const close = (restore = true) => {
    state.open = false; btn.setAttribute("aria-expanded", "false");
    (panel || drawer).classList.remove("is-open"); scrim && scrim.classList.remove("is-open");
    if (restore) btn.focus({ preventScroll: true });
  };

  const choose = (code) => {
    const l = REGISTRY.find(x => x.code === code); if (!l) return;      // 未公開語系不可選
    state.locale = code;
    // 原型示意：只切換文件語言/方向與控制項自身文案；網站內容翻譯屬 K13 runtime（H/A 實作），此處不假裝已翻譯
    document.documentElement.lang = code; document.documentElement.dir = l.dir;
    applyText(); close();
    const msg = `${l.endonym} · ${t("lang.applied")}`;
    live.textContent = msg; statusEl.textContent = msg; statusEl.classList.add("is-on");
    clearTimeout(choose._t); choose._t = setTimeout(() => statusEl.classList.remove("is-on"), 2600);
  };

  const applyTheme = () => {
    document.documentElement.classList.toggle("yy-theme-mothers", state.theme === "mothers-day");
    const hero = document.querySelector(".hero-bg");
    if (hero && !petals) {
      petals = document.createElementNS(ns, "svg"); petals.setAttribute("class", "yyle-petals"); petals.setAttribute("aria-hidden", "true");
      petals.setAttribute("viewBox", "0 0 1440 900"); petals.setAttribute("preserveAspectRatio", "xMidYMid slice");
      petals.innerHTML = '<path d="M1180 120c40-60 120-70 150-20s-20 120-90 140c-60 18-100-50-60-120Z"/><path d="M1238 150c26 30 40 70 30 108"/>'
        + '<path d="M150 760c30-48 96-58 120-18s-14 96-72 112c-48 14-80-40-48-94Z"/><path d="M196 786c22 24 32 56 24 86"/>';
      hero.prepend(petals); nodes.push(petals);
    }
  };

  const destroy = () => {
    listeners.forEach(([el, ev, fn, opt]) => el.removeEventListener(ev, fn, opt));
    nodes.forEach(n => n.remove()); document.documentElement.classList.remove("yy-theme-mothers");
    document.documentElement.lang = "zh-Hant"; document.documentElement.dir = "ltr"; delete window.__yyLangProto;
  };

  mount(); applyTheme();
  { const l0 = REGISTRY.find(x => x.code === state.locale); if (l0) { document.documentElement.lang = l0.code; document.documentElement.dir = l0.dir; } }
  window.__yyLangProto = {
    get state() { return { ...state }; },
    open, close, choose, destroy,
    set(opts = {}) {
      const remount = opts.variant && opts.variant !== state.variant;
      Object.assign(state, opts, { open: false });
      if (remount) {
        const keep = { ...state }; destroy();
        const s = document.getElementById("yyle-proto-src"); if (s) { window.__yyLangProtoInit = keep; (0, eval)(s.textContent); }
        return;
      }
      if (opts.locale) choose(opts.locale);
      applyTheme();
    },
  };
})();
