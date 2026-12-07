/* W0-05 語言入口原型：頁內檢查工具（R2）。注入後使用 window.__yyChecks.*，回傳可存檔的 JSON。
 * 只讀取 DOM／計算樣式，不改頁面（snapshot/diff 用來證明 destroy 完整還原）。
 */
(() => {
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r, g, b, a }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const blend = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 });
  // 往上找第一個不透明背景（原型面板已不透明；頁面底色預設 #080706）
  const bgOf = (el) => { let layers = []; for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; } } let base = { r: 8, g: 7, b: 6, a: 1 }; for (const l of layers.reverse()) base = blend(l, base); return base; };
  const ratio = (el) => { const fg = parse(getComputedStyle(el).color); const bg = bgOf(el); const c = blend(fg, bg); const [L1, L2] = [lum(c), lum(bg)].sort((a, b) => b - a); return +((L1 + 0.05) / (L2 + 0.05)).toFixed(2); };
  const hex = (c) => "#" + [c.r, c.g, c.b].map(v => Math.round(v).toString(16).padStart(2, "0")).join("");

  const contrast = (pairs) => pairs.map(([name, sel, min]) => {
    const el = document.querySelector(sel); if (!el) return { name, sel, result: "NOT_FOUND" };
    const r = ratio(el); return { name, fg: hex(blend(parse(getComputedStyle(el).color), bgOf(el))), bg: hex(bgOf(el)), ratio: r, min, pass: r >= min };
  });

  // 可點範圍：取元素 rect，並以 elementFromPoint 探測外擴（偽元素擴大的命中區也算）
  const hitBox = (el) => {
    const r = el.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const hits = (x, y) => { const e = document.elementFromPoint(x, y); return !!e && (e === el || el.contains(e)); };
    let top = 0; while (top < 20 && hits(cx, r.top - top - 1)) top++;
    let bot = 0; while (bot < 20 && hits(cx, r.bottom + bot)) bot++;
    return { w: Math.round(r.width), h: Math.round(r.height), hitH: Math.round(r.height + top + bot) };
  };
  const targets = (sels) => sels.flatMap(sel => [...document.querySelectorAll(sel)].filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden").slice(0, 3)
    .map(e => { const b = hitBox(e); return { sel, label: (e.getAttribute("aria-label") || e.textContent).trim().slice(0, 20), ...b, pass: b.w >= 44 && b.hitH >= 44 }; }));

  const snapshot = () => {
    const h = document.documentElement;
    return {
      htmlLang: h.getAttribute("lang"), htmlDir: h.getAttribute("dir"), htmlClass: h.className, htmlStyle: h.getAttribute("style"),
      bodyChildren: document.body.children.length, inertCount: document.querySelectorAll("[inert]").length,
      yyleNodes: document.querySelectorAll('[class*="yyle-"],#yyle-style').length,
      yyleAttrs: document.querySelectorAll("[data-yyle-host],[data-yyle-navlink]").length,
      navLinksVisible: [...document.querySelectorAll('nav a[href="/works"]')].filter(a => getComputedStyle(a).display !== "none").length,
      styleTags: document.querySelectorAll("style").length,
      api: typeof window.__yyLangProto,
    };
  };
  const diff = (a, b) => Object.keys(a).filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map(k => ({ key: k, before: a[k], after: b[k] }));

  // reduced-motion：CSSOM 檢查原型樣式表確實含 media 規則，並在強制類別下量測 transition/animation
  const reducedMotion = () => {
    const sheet = document.getElementById("yyle-style")?.sheet; if (!sheet) return { result: "NO_SHEET" };
    const mq = [...sheet.cssRules].filter(r => r.media && /prefers-reduced-motion/.test(r.media.mediaText));
    const h = document.documentElement; h.classList.add("yyle-force-rm");
    const sample = [".yyle-panel", ".yyle-drawer", ".yyle-scrim", ".yyle-btn", ".yyle-opt"].map(sel => { const e = document.querySelector(sel); return e ? { sel, transition: getComputedStyle(e).transitionDuration } : { sel, transition: "NOT_FOUND" }; });
    h.classList.remove("yyle-force-rm");
    return { mediaRules: mq.length, mediaRuleSelectors: mq.flatMap(r => [...r.cssRules].map(x => x.selectorText)).length, forcedSample: sample, osPrefersReduced: matchMedia("(prefers-reduced-motion: reduce)").matches };
  };

  window.__yyChecks = { contrast, targets, snapshot, diff, reducedMotion, ratio };
})();
