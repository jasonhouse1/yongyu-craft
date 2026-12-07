"use client";
/**
 * K13 混合 H 語言入口（#63 S2）。
 * - 桌機（>640px）A：不透明單欄 listbox。
 * - 手機（≤640px）B：portal 到 body 的底部面板，第一層兩個入口：目錄／語言。
 * - 後台 operate：工具列尺寸，桌機與手機都用 A 清單。
 * - 關閉狀態只顯示中性 glyph（無固定語言文字、無國旗）；glyph 為可替換 slot。
 * - 只吃「公開 DTO」（code/endonym/dir）；不接觸語言包、manifest 或權限資料（#64 R01）。
 *   可選清單由伺服器依 registry 發布門產生；少於 2 個可選語系時不顯示語言部分。
 * - 所有可見／報讀文字由呼叫端以 labels 傳入（已翻譯），本元件不硬編碼介面文字。
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { SwitchController, type SwitchRunner, type SwitchState } from "./switch-controller";
import { DefaultGlyph } from "./glyph";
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
  /** 關閉入口的可及名稱（例：「語言與選單」） */
  readonly open: string;
  readonly language: string;
  readonly index: string;
  readonly close: string;
  readonly back: string;
  /** 可含 {name} */
  readonly switching: string;
  /** 可含 {name} */
  readonly switched: string;
  /** 可含 {name}、{current} */
  readonly failed: string;
  readonly retry: string;
}

export interface LanguageEntryProps {
  readonly variant?: "site" | "operate";
  readonly options: readonly LocaleOption[];
  readonly current: string;
  readonly onSwitch: SwitchRunner;
  readonly labels: LanguageEntryLabels;
  /** 手機 B 的「目錄」內容；未給則手機也只顯示語言 */
  readonly navItems?: readonly NavItem[];
  /** 可替換的關閉狀態 glyph（R2 圖示定稿前用預設中性 glyph） */
  readonly glyph?: ReactNode;
  readonly mobileQuery?: string;
  /** 自訂連結元件（例：next/link）；預設 <a> */
  readonly renderLink?: (item: NavItem, props: { className: string; onClick: () => void }) => ReactNode;
}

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

export function LanguageEntry(props: LanguageEntryProps) {
  const { variant = "site", options, current, onSwitch, labels, navItems, glyph, mobileQuery = MOBILE_QUERY, renderLink } = props;
  const isMobile = useMediaQuery(mobileQuery);
  const sheetMode = variant === "site" && isMobile;
  const hasLanguages = options.length >= 2;
  const hasIndex = sheetMode && !!navItems?.length;

  const allowedKey = options.map((o) => o.code).join("|");
  const runRef = useRef(onSwitch);
  useEffect(() => { runRef.current = onSwitch; }, [onSwitch]);
  const controller = useMemo(
    () => new SwitchController(current, (c, sig) => runRef.current(c, sig), new Set(allowedKey ? allowedKey.split("|") : [current])),
    // 只依可選清單重建；current 變動用 sync 同步（重建會把進行中的成功切換誤判為取消）
    [allowedKey],
  );
  useEffect(() => () => controller.dispose(), [controller]);
  useEffect(() => { controller.sync(current); }, [controller, current]);
  const state: SwitchState = useSyncExternalStore(
    useCallback((cb) => controller.subscribe(cb), [controller]),
    () => controller.snapshot,
    () => controller.snapshot,
  );

  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"root" | "index" | "language">("root");
  const [announce, setAnnounce] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const listId = `${uid}-list`;
  const titleId = `${uid}-title`;

  const close = useCallback((returnFocus = true) => {
    controller.cancel();
    setOpen(false);
    setView("root");
    if (returnFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  }, [controller]);

  // 斷點切換時收起（避免 A/B 兩種表面同時存在）
  useEffect(() => { if (open) close(false); }, [sheetMode]);

  // A：點外部關閉
  useEffect(() => {
    if (!open || sheetMode) return;
    const onDown = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) close(false); };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open, sheetMode, close]);

  // 開啟 A 時把焦點放在目前語系（roving tabindex）
  useEffect(() => {
    if (!open || sheetMode) return;
    const sel = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]') ?? listRef.current?.querySelector<HTMLElement>('[role="option"]');
    sel?.focus();
  }, [open, sheetMode]);

  // B：modal——其他節點 inert、鎖捲動、焦點進入面板
  useEffect(() => {
    if (!open || !sheetMode) return;
    const host = sheetRef.current?.parentElement; // portal 容器
    const touched: Element[] = [];
    for (const el of Array.from(document.body.children)) {
      if (el === host || el.hasAttribute("inert")) continue;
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
  }, [open, sheetMode]);

  useEffect(() => {
    if (!open || !sheetMode) return;
    const target = view === "language"
      ? sheetRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')
      : sheetRef.current?.querySelector<HTMLElement>("[data-le-first]");
    (target ?? sheetRef.current?.querySelector<HTMLElement>("button, a"))?.focus();
  }, [open, sheetMode, view]);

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
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        if (sheetMode) setView("root"); else close(true);
        return;
      case "Tab":
        if (!sheetMode) close(false);
        return;
    }
  };

  const onSheetKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (view !== "root") setView("root"); else close(true);
      return;
    }
    if (e.key !== "Tab") return;
    const f = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button, a[href], [tabindex="0"]')).filter((el) => !el.hasAttribute("disabled"));
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  if (!hasLanguages && !hasIndex) return null;

  const list = (
    <ul
      ref={listRef}
      id={listId}
      role="listbox"
      aria-label={labels.language}
      aria-busy={state.status === "pending" || undefined}
      className={s.panel}
      onKeyDown={onListKey}
    >
      {options.map((o) => {
        const selected = o.code === state.current;
        return (
          <li
            key={o.code}
            role="option"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            data-code={o.code}
            lang={o.code}
            className={s.option}
            onClick={() => void choose(o.code)}
          >
            <span className={s.mark} aria-hidden="true">{selected ? "✓" : ""}</span>
            <span className={s.endonym} dir={o.dir}>{o.endonym}</span>
            {state.pending === o.code && <span className={s.busy} aria-hidden="true">…</span>}
          </li>
        );
      })}
      {state.status === "failed" && (
        <li role="presentation" className={s.status}>
          <span>{formatText(labels.failed, { name: findName(options, state.failed), current: findName(options, state.current) })}</span>
          <button type="button" className={s.retry} onClick={() => state.failed && void choose(state.failed)}>{labels.retry}</button>
        </li>
      )}
    </ul>
  );

  const live = <p className={s.srOnly} role="status" aria-live="polite">{announce}</p>;

  const sheet = open && sheetMode && typeof document !== "undefined" && createPortal(
    <div>
      <div className={s.scrim} onClick={() => close(true)} onWheel={(e) => e.preventDefault()} aria-hidden="true" />
      <div ref={sheetRef} className={s.sheet} role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onSheetKey}>
        <div className={s.sheetHead}>
          {view === "root" ? (
            <h2 id={titleId} className={s.sheetTitle}>{labels.open}</h2>
          ) : (
            <button type="button" className={s.close} aria-label={labels.back} onClick={() => setView("root")}>
              <span aria-hidden="true">‹</span>
            </button>
          )}
          {view !== "root" && <h2 id={titleId} className={s.sheetTitle}>{view === "index" ? labels.index : labels.language}</h2>}
          <button type="button" className={s.close} aria-label={labels.close} onClick={() => close(true)}>
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <div className={s.sheetBody}>
          {view === "root" && (
            <ul className={s.entries}>
              {hasIndex && (
                <li><button type="button" data-le-first className={s.entry} onClick={() => setView("index")}>{labels.index}</button></li>
              )}
              {hasLanguages && (
                <li>
                  <button type="button" {...(!hasIndex ? { "data-le-first": "" } : {})} className={s.entry} onClick={() => setView("language")}>
                    <span>{labels.language}</span>
                    <span className={s.entryValue} lang={state.current} dir={options.find((o) => o.code === state.current)?.dir}>{findName(options, state.current)}</span>
                  </button>
                </li>
              )}
            </ul>
          )}
          {view === "index" && navItems && (
            <ul className={s.entries}>
              {navItems.map((item, i) => {
                const p = { className: s.navLink, onClick: () => close(false) };
                return (
                  <li key={item.href}>
                    {renderLink ? renderLink(item, p) : (
                      <a href={item.href} aria-current={item.current ? "page" : undefined} {...(i === 0 ? { "data-le-first": "" } : {})} {...p}>{item.label}</a>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {view === "language" && list}
        </div>
        {live}
      </div>
    </div>,
    document.body,
  );

  return (
    <div ref={rootRef} className={`${s.root} ${variant === "operate" ? s.operate : ""}`} data-le-variant={variant}>
      <button
        ref={triggerRef}
        type="button"
        className={s.trigger}
        aria-label={labels.open}
        aria-haspopup={sheetMode ? "dialog" : "listbox"}
        aria-expanded={open}
        aria-controls={open && !sheetMode ? listId : undefined}
        onClick={() => (open ? close(true) : setOpen(true))}
      >
        {glyph ?? <DefaultGlyph className={s.glyph} />}
      </button>
      {open && !sheetMode && list}
      {!sheetMode || !open ? live : null}
      {sheet || null}
    </div>
  );
}
