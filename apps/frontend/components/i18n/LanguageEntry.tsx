"use client";
/**
 * K13 混合 H 語言入口（#63 S2；#64 R2 定向修正，對照 #62 V02）。
 * - 桌機（>640px）A：語言 glyph → 不透明單欄 listbox（狀態列與重試鈕在 listbox 外）。
 * - 手機（≤640px）H：第一層保留「兩個獨立入口」——語言 glyph 與「目錄」。兩者開啟同一個 portal 側欄
 *   （編號目錄 01／02／03 ＋ 語言一節），各自聚焦到自己的段落；頁面原本的文字連結在手機收進目錄。
 *   只有一個公開語系時：語言入口與語言一節隱藏，目錄保留。
 * - 後台 operate：工具列尺寸，一律 A 清單，無目錄。
 * - 關閉狀態只顯示中性 glyph（無固定語言文字、無國旗）；glyph 為可替換 slot（R2 圖示未定稿）。
 * - 只吃「公開 DTO」（code/endonym/dir），不接觸語言包／manifest／權限資料。
 * - 所有可見／報讀文字由呼叫端以 labels 傳入（已翻譯）。
 * - 切換為兩段式：prepare（無副作用）→ 只有最後一次請求才會 commit（見 switch-controller）。
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { SwitchController, type SwitchPreparer, type SwitchState } from "./switch-controller";
import { DefaultGlyph, IndexGlyph } from "./glyph";
import { formatText } from "../../lib/i18n/message";
import s from "./LanguageEntry.module.css";

export interface LocaleOption {
  readonly code: string;
  readonly endonym: string;
  readonly dir: "ltr" | "rtl";
}

export interface NavItem {
  readonly href: string;
  readonly label: string;
  readonly current?: boolean;
}

export interface LanguageEntryLabels {
  /** 語言入口的可及名稱（例：「切換語言」） */
  readonly languageOpen: string;
  /** 語言段落標題（例：「語言」） */
  readonly language: string;
  /** 目錄入口的可及名稱（例：「開啟目錄」） */
  readonly indexOpen: string;
  /** 目錄標題（例：「目錄」） */
  readonly index: string;
  readonly close: string;
  /** 可含 {name} */
  readonly switching: string;
  /** 可含 {name} */
  readonly switched: string;
  /** 可含 {name}、{current} */
  readonly failed: string;
  readonly retry: string;
}

export interface LinkRenderProps {
  readonly className: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
  readonly "aria-current"?: "page";
}

export interface LanguageEntryProps {
  readonly variant?: "site" | "operate";
  readonly options: readonly LocaleOption[];
  readonly current: string;
  readonly prepare: SwitchPreparer;
  readonly labels: LanguageEntryLabels;
  /** 手機目錄內容（通常＝頁面原本的導覽連結）；未給則無目錄入口 */
  readonly navItems?: readonly NavItem[];
  /** 可替換的語言 glyph（R2 圖示定稿前用預設中性 glyph） */
  readonly glyph?: ReactNode;
  readonly indexGlyph?: ReactNode;
  /** 自訂連結元件（例：next/link）；預設 <a> */
  readonly renderLink?: (item: NavItem, props: LinkRenderProps) => ReactNode;
  /** 兩個入口都不可見時（例：zh-only 從手機跨到桌機，目錄鈕被 CSS 隱藏）的焦點去處；由宿主提供可見元素 */
  readonly focusFallback?: () => HTMLElement | null;
}

/** 與 CSS 的 640px 斷點一致 */
const MOBILE_QUERY = "(max-width: 640px)";

function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((cb: () => void) => {
    const mq = window.matchMedia(query);
    mq.addEventListener("change", cb);
    window.addEventListener("resize", cb); // 背景分頁 matchMedia 事件可能不觸發，用 resize 補
    return () => { mq.removeEventListener("change", cb); window.removeEventListener("resize", cb); };
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

const findName = (options: readonly LocaleOption[], code: string | null) => options.find((o) => o.code === code)?.endonym ?? code ?? "";
const visible = (el: HTMLElement | null) => !!el && el.getClientRects().length > 0;
const CloseIcon = () => (<svg viewBox="0 0 14 14" aria-hidden="true" focusable="false"><path d="M1 1l12 12M13 1L1 13" /></svg>);

type Surface = null | { kind: "panel" } | { kind: "drawer"; from: "lang" | "menu" };

export function LanguageEntry(props: LanguageEntryProps) {
  const { variant = "site", options, current, prepare, labels, navItems, glyph, indexGlyph, renderLink, focusFallback } = props;
  const fallbackRef = useRef(focusFallback);
  useEffect(() => { fallbackRef.current = focusFallback; }, [focusFallback]);
  const isMobile = useMediaQuery(MOBILE_QUERY);
  const hasLanguages = options.length >= 2;
  const hasIndex = variant === "site" && !!navItems?.length;

  const allowedKey = options.map((o) => o.code).join("|");
  const prepareRef = useRef(prepare);
  useEffect(() => { prepareRef.current = prepare; }, [prepare]);
  // 只依可選清單重建；current 變動用 sync 同步（重建會把進行中的成功切換誤判為取消）
  const initialCurrent = useRef(current);
  const controller = useMemo(
    () => new SwitchController(initialCurrent.current, (c, sig) => prepareRef.current(c, sig), new Set(allowedKey ? allowedKey.split("|") : [initialCurrent.current])),
    [allowedKey],
  );
  useEffect(() => () => controller.dispose(), [controller]);
  useEffect(() => { controller.sync(current); }, [controller, current]);
  const state: SwitchState = useSyncExternalStore(
    useCallback((cb) => controller.subscribe(cb), [controller]),
    () => controller.snapshot,
    () => controller.snapshot,
  );

  const [surface, setSurface] = useState<Surface>(null);
  const [focusCode, setFocusCode] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const langRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<"lang" | "menu">("lang");
  const uid = useId();
  const listId = `${uid}-list`;
  const langHeadId = `${uid}-lang`;
  const indexHeadId = `${uid}-index`;
  const drawerId = `${uid}-drawer`;

  // 焦點歸還在「關閉已 commit、inert 已移除」之後才做（不能用 rAF：非離散事件觸發的關閉，rAF 可能早於 commit，
  // 此時入口仍在 inert 內，focus() 會靜默失敗）。優先原本開啟的入口，不可見則改另一個。
  const returnFocusRef = useRef(false);
  const close = useCallback((returnFocus = true) => {
    controller.cancel(); // 任何方式離開（Esc、關閉鈕、點外部、跨斷點）都取消待決切換
    returnFocusRef.current = returnFocus;
    setSurface(null);
    setFocusCode(null);
  }, [controller]);

  const openFrom = (from: "lang" | "menu") => {
    openerRef.current = from;
    if (variant === "operate" || (from === "lang" && !isMobile)) setSurface({ kind: "panel" });
    else setSurface({ kind: "drawer", from });
  };

  // 開啟中跨越斷點：收起並把焦點還給仍可見的入口
  const lastMobile = useRef(isMobile);
  useEffect(() => {
    if (lastMobile.current !== isMobile && surface) close(true);
    lastMobile.current = isMobile;
  }, [isMobile, surface, close]);

  // A：點外部關閉
  useEffect(() => {
    if (surface?.kind !== "panel") return;
    const onDown = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) close(false); };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [surface, close]);

  // 開啟後的初始焦點
  useEffect(() => {
    if (!surface) return;
    const scope = surface.kind === "panel" ? panelRef.current : drawerRef.current;
    if (!scope) return;
    const cur = scope.querySelector<HTMLElement>('[role="option"][aria-selected="true"]') ?? scope.querySelector<HTMLElement>('[role="option"]');
    const target = surface.kind === "drawer" && surface.from === "menu" ? scope.querySelector<HTMLElement>("[data-le-index] a") ?? cur : cur;
    (target ?? scope.querySelector<HTMLElement>("button, a"))?.focus();
  }, [surface, mounted]);

  // H 側欄：modal——其他節點 inert、鎖捲動（live region 不受影響）
  useEffect(() => {
    if (surface?.kind !== "drawer") return;
    const host = drawerRef.current?.closest("[data-le-host]");
    const touched: Element[] = [];
    for (const el of Array.from(document.body.children)) {
      if (el === host || el.hasAttribute("data-le-live") || el.hasAttribute("inert")) continue;
      el.setAttribute("inert", "");
      touched.push(el);
    }
    const html = document.documentElement;
    const prevOverflow = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      for (const el of touched) el.removeAttribute("inert");
      html.style.overflow = prevOverflow;
    };
  }, [surface, mounted]);

  useEffect(() => {
    if (surface || !returnFocusRef.current) return;
    returnFocusRef.current = false;
    const first = openerRef.current === "menu" ? menuRef.current : langRef.current;
    const second = openerRef.current === "menu" ? langRef.current : menuRef.current;
    const fb = fallbackRef.current?.() ?? null;
    (visible(first) ? first : visible(second) ? second : visible(fb) ? fb : null)?.focus();
  }, [surface]);

  const choose = useCallback(async (code: string) => {
    const name = findName(options, code);
    if (code !== controller.snapshot.current) setAnnounce(formatText(labels.switching, { name }));
    const outcome = await controller.choose(code);
    if (outcome === "applied") {
      setAnnounce(formatText(labels.switched, { name }));
      close(true);
    } else if (outcome === "failed") {
      setAnnounce(formatText(labels.failed, { name, current: findName(options, controller.snapshot.current) }));
    } else if (outcome === "noop") {
      close(true);
    }
  }, [controller, options, labels, close]);

  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]'));
    const i = items.indexOf(document.activeElement as HTMLElement);
    const move = (n: number) => { e.preventDefault(); items[(n + items.length) % items.length]?.focus(); };
    switch (e.key) {
      case "ArrowDown": return move(i + 1);
      case "ArrowUp": return move(i - 1);
      case "Home": return move(0);
      case "End": return move(items.length - 1);
      case "Enter":
      case " ": {
        e.preventDefault();
        const code = (document.activeElement as HTMLElement | null)?.dataset.code;
        if (code) void choose(code);
        return;
      }
    }
  };

  const onPanelKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); return; }
    if (e.key === "Tab") {
      // Tab 離開面板＝關閉（焦點自然往下一個元素）；面板內有重試鈕時讓 Tab 先走到它
      const focusables = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button, [tabindex="0"]'));
      const last = focusables[focusables.length - 1];
      if ((!e.shiftKey && document.activeElement === last) || (e.shiftKey && document.activeElement === focusables[0])) close(false);
    }
  };

  const onDrawerKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") { e.preventDefault(); close(true); return; }
    if (e.key !== "Tab") return;
    const f = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('a[href], button, [tabindex="0"]')).filter((el) => !el.hasAttribute("disabled"));
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  if (!hasLanguages && !hasIndex) return null;

  const rovingCode = focusCode && options.some((o) => o.code === focusCode) ? focusCode : state.current;
  const list = (labelledBy: string) => (
    <ul id={listId} role="listbox" aria-labelledby={labelledBy} aria-busy={state.status === "pending" || undefined} className={s.list} onKeyDown={onListKey}>
      {options.map((o) => {
        const selected = o.code === state.current;
        return (
          <li key={o.code} role="option" aria-selected={selected} tabIndex={o.code === rovingCode ? 0 : -1} data-code={o.code} lang={o.code}
            className={s.option} onClick={() => void choose(o.code)} onFocus={() => setFocusCode(o.code)}>
            <span className={s.mark} aria-hidden="true">{selected ? "✓" : ""}</span>
            <span className={s.endonym} dir={o.dir}>{o.endonym}</span>
            {state.pending === o.code && <span className={s.busy} aria-hidden="true">…</span>}
          </li>
        );
      })}
    </ul>
  );
  // 狀態列在 listbox 之外（listbox 只能含 option）
  const status = state.status === "failed" ? (
    <div className={s.status}>
      <span>{formatText(labels.failed, { name: findName(options, state.failed), current: findName(options, state.current) })}</span>
      <button type="button" className={s.retry} onClick={() => state.failed && void choose(state.failed)}>{labels.retry}</button>
    </div>
  ) : null;

  const drawer = surface?.kind === "drawer" && mounted && createPortal(
    <div data-le-host="">
      <div className={s.scrim} onClick={() => close(true)} onWheel={(e) => e.preventDefault()} aria-hidden="true" />
      <div ref={drawerRef} id={drawerId} className={s.drawer} role="dialog" aria-modal="true" aria-labelledby={hasIndex ? indexHeadId : langHeadId} onKeyDown={onDrawerKey} data-lenis-prevent="">
        <div className={s.drawerHead}>
          <p id={hasIndex ? indexHeadId : undefined} className={s.eyebrow}>{hasIndex ? labels.index : ""}</p>
          <button type="button" className={s.close} aria-label={labels.close} onClick={() => close(true)}><CloseIcon /></button>
        </div>
        {hasIndex && (
          <ol className={s.index} data-le-index="">
            {navItems!.map((item, i) => {
              const children = (<><span className={s.num} aria-hidden="true">{String(i + 1).padStart(2, "0")}</span><span>{item.label}</span></>);
              const p: LinkRenderProps = { className: s.indexLink, onClick: () => close(false), children, ...(item.current ? { "aria-current": "page" as const } : {}) };
              return <li key={item.href}>{renderLink ? renderLink(item, p) : <a href={item.href} {...p} />}</li>;
            })}
          </ol>
        )}
        {hasLanguages && (
          <section className={s.langSection} aria-labelledby={langHeadId}>
            <p id={langHeadId} className={s.eyebrow}>{glyph ?? <DefaultGlyph className={s.glyph} />}<span>{labels.language}</span></p>
            {status}
            {list(langHeadId)}
          </section>
        )}
      </div>
    </div>,
    document.body,
  );

  // live region：常駐、portal 到 body、不會被 inert，開關面板不會遺失播報
  const live = mounted && createPortal(
    <div data-le-live="" className={s.srOnly} role="status" aria-live="polite">{announce}</div>,
    document.body,
  );

  return (
    <div ref={rootRef} className={`${s.root} ${variant === "operate" ? s.operate : ""}`} data-le-variant={variant}>
      {hasLanguages && (
        <button
          ref={langRef}
          type="button"
          className={s.trigger}
          aria-label={labels.languageOpen}
          aria-haspopup={variant === "site" && isMobile ? "dialog" : "listbox"}
          aria-expanded={!!surface && openerRef.current === "lang"}
          aria-controls={surface?.kind === "panel" ? listId : surface?.kind === "drawer" ? drawerId : undefined}
          onClick={() => (surface ? close(true) : openFrom("lang"))}
        >
          {glyph ?? <DefaultGlyph className={s.glyph} />}
        </button>
      )}
      {hasIndex && (
        <button
          ref={menuRef}
          type="button"
          className={`${s.trigger} ${s.indexTrigger}`}
          aria-label={labels.indexOpen}
          aria-haspopup="dialog"
          aria-expanded={!!surface && openerRef.current === "menu"}
          aria-controls={surface?.kind === "drawer" ? drawerId : undefined}
          onClick={() => (surface ? close(true) : openFrom("menu"))}
        >
          {indexGlyph ?? <IndexGlyph className={s.glyph} />}
        </button>
      )}
      {surface?.kind === "panel" && (
        <div ref={panelRef} className={s.panel} onKeyDown={onPanelKey}>
          <p id={langHeadId} className={s.srOnly}>{labels.language}</p>
          {list(langHeadId)}
          {status}
        </div>
      )}
      {drawer || null}
      {live || null}
    </div>
  );
}
