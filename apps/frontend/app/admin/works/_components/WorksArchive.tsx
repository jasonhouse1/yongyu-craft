"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { categoryLabel, CATEGORY_OPTIONS } from "@/lib/categories";
import { mapApiWork, type ApiWork, type WorkRow, WORKS_PAGE_SIZE, WORKS_MAX_PAGES } from "./work-mapping";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";
const BATCH_CONCURRENCY = 4; // 限制同時發出的更新請求數，避免瞬間打爆後端

type Status = WorkRow["status"];
type Filters = { q: string; cat: string; mat: string; state: string; photo: string };
type RefetchResult =
  | { status: "complete"; works: WorkRow[]; total: number }
  | { status: "incomplete"; works: WorkRow[]; total: number }
  | { status: "failed" };

const statusNames: Record<Status, string> = { published: "已發佈", draft: "草稿", archived: "已封存" };
const kindNames: Record<WorkRow["priceType"], string> = { fixed: "固定價格", range: "價格區間", inquiry: "詢價制" };
const EMPTY: Filters = { q: "", cat: "", mat: "", state: "", photo: "" };

function money(n: number, currency: string): string {
  const cur = currency || "TWD";
  const prefix = cur === "TWD" ? "NT$" : `${cur} `;
  return `${prefix}${Math.round(n).toLocaleString("zh-TW")}`;
}
/** 依價格模式格式化顯示金額；缺金額回「未設定」提示（供價格規則檢核）。 */
function formatPrice(w: WorkRow): string {
  if (w.priceType === "fixed") return w.price != null ? money(w.price, w.currency) : "未設定";
  if (w.priceType === "range") {
    if (w.priceMin != null && w.priceMax != null) return `${money(w.priceMin, w.currency)}–${money(w.priceMax, w.currency)}`;
    if (w.priceMin != null) return `${money(w.priceMin, w.currency)} 起`;
    if (w.priceMax != null) return `至 ${money(w.priceMax, w.currency)}`;
    return "未設定";
  }
  return "—";
}
/** 價格模式需要金額卻未填（固定缺 price、區間上下限皆缺）→ 前台不會顯示價格。 */
function priceIncomplete(w: WorkRow): boolean {
  if (w.priceType === "fixed") return w.price == null;
  if (w.priceType === "range") return w.priceMin == null && w.priceMax == null;
  return false;
}

/* ── 圖示 ── */
const ICONS: Record<string, string> = {
  home: '<path d="m3 10 9-7 9 7v10H3z"/><path d="M9 20v-7h6v7"/>',
  archive: '<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18M9 14h6"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.5"/><path d="m3 18 6-6 4 4 3-3 5 5"/>',
  layers: '<path d="m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  message: '<path d="M4 4h16v13H9l-5 4z"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21v-3a7 7 0 0 1 14 0v3M17 4a4 4 0 0 1 0 8M19 15a5 5 0 0 1 3 6"/>',
  file: '<path d="M5 3h10l4 4v14H5zM14 3v6h5M8 13h8M8 17h8"/>',
  flag: '<path d="M5 21V3l14 3-4 6-10-2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2m10-10 2-2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2m10-10 2-2"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  list: '<path d="M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  filter: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  arrow: '<path d="m9 5 7 7-7 7"/>',
  folder: '<path d="M3 6h7l3 3h8v11H3z"/>',
  star: '<path d="m12 3 2.7 5.8 6.3.8-4.7 4.3 1.2 6.3L12 17.6 6.5 20.5l1.2-6.3L3 9.9l6.3-.8z"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
};
function Icon({ n }: { n: string }) {
  return (
    <svg className="ic" viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[n] ?? "" }} />
  );
}

function getAdminKey(): string {
  if (typeof document === "undefined") return "";
  const m = document.cookie.match(/(?:^|;\s*)admin_key=([^;]*)/);
  return m ? decodeURIComponent(m[1]) : "";
}

/* 線稿識別符號（尚未上傳封面時用；明確標示為示意，不冒充真實商品照） */
function lineArt(categoryId: string, materials: string[]) {
  const stroke = materials.some((m) => m.includes("玫瑰"))
    ? "#a97c69"
    : materials.some((m) => m.includes("黃金"))
      ? "#a28342"
      : materials.some((m) => m.includes("翡翠"))
        ? "#668475"
        : "#858b91";
  const c = categoryId.toLowerCase();
  const art =
    c === "ring"
      ? '<ellipse cx="36" cy="41" rx="22" ry="15" transform="rotate(-22 36 41)" stroke-width="5"/><ellipse cx="36" cy="41" rx="26" ry="19" transform="rotate(-22 36 41)" stroke-width="1.1"/>'
      : c === "necklace" || c === "pendant"
        ? '<path d="M13 9Q10 40 36 48Q62 40 59 9" stroke-width="2.2" stroke-dasharray="2 2"/><path d="m36 45 10 12-10 10-10-10z" stroke-width="2"/>'
        : c === "bangle" || c === "bracelet" || c === "anklet"
          ? '<ellipse cx="36" cy="36" rx="29" ry="18" transform="rotate(-24 36 36)" stroke-width="7"/><ellipse cx="36" cy="36" rx="29" ry="18" transform="rotate(-24 36 36)" stroke-width="1.1" stroke="#f8f1dc"/>'
          : c === "earring"
            ? '<path d="M17 15q-8 0-8 9t8 8q8 0 8-8t-8-9M50 15q-8 0-8 9t8 8q8 0 8-8t-8-9M17 32v8m33-8v8M17 40l9 13-9 11-9-11zM50 40l9 13-9 11-9-11z" stroke-width="2.5"/>'
            : '<path d="m36 12 20 24-20 24-20-24zM36 12v48M16 36h40" stroke-width="2"/>';
  return (
    <svg
      viewBox="0 0 72 72"
      fill="none"
      stroke={stroke}
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: art }}
    />
  );
}

function Thumb({ w }: { w: WorkRow }) {
  if (w.coverImage) {
    return (
      <div className="thumb" aria-label={`${w.titleZh} 封面`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={w.coverImage} alt="" loading="lazy" />
      </div>
    );
  }
  return (
    <div className="thumb" aria-label={`${categoryLabel(w.categoryId)}示意線稿（尚未上傳封面）`}>
      {lineArt(w.categoryId, w.materials)}
      <span className="mini">示意</span>
    </div>
  );
}

/** 併發上限的逐筆執行器，回傳與輸入同序的結果（供批次更新限流）。 */
async function runLimited<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<PromiseSettledResult<void>[]> {
  const results: PromiseSettledResult<void>[] = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const idx = cursor++;
      try {
        await fn(items[idx]);
        results[idx] = { status: "fulfilled", value: undefined };
      } catch (e) {
        results[idx] = { status: "rejected", reason: e };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export default function WorksArchive({
  initialWorks,
  loadError,
  truncated,
  totalCount,
}: {
  initialWorks: WorkRow[];
  loadError?: boolean;
  truncated?: boolean;
  totalCount?: number;
}) {
  const router = useRouter();
  const [data, setData] = useState<WorkRow[]>(initialWorks);
  // 資料完整度（會隨「重新取得伺服器資料」更新）：ok / truncated(超限或分頁不一致) / error(連線失敗)。
  const [dataState, setDataState] = useState<"ok" | "truncated" | "error">(
    loadError ? "error" : truncated ? "truncated" : "ok",
  );
  const [catalogTotal, setCatalogTotal] = useState<number>(totalCount ?? initialWorks.length);
  // 資料不完整（連線失敗或超過載入上限）→ 停用可能造成誤判的批次管理與完整匯出。
  const incomplete = dataState !== "ok";
  const opBusy = useRef(false); // 防止批次/儲存/復原/重讀彼此重入
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [view, setView] = useState("all");
  const [mode, setMode] = useState<"list" | "grid">("list");
  const [sort, setSort] = useState<"latest" | "name" | "slug">("latest");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(8);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saved, setSaved] = useState<{ name: string; filters: Filters }[]>([]);
  const [showFilters, setShowFilters] = useState(true);
  const [dark, setDark] = useState(false);
  const [editing, setEditing] = useState<WorkRow | null>(null);
  const [toast, setToast] = useState<{ msg: string; undo?: () => void } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const savedPersistReady = useRef(false);

  useEffect(() => {
    const saved = typeof localStorage !== "undefined" && localStorage.getItem("yy-studio-theme");
    if (saved === "dark") setDark(true);
  }, []);
  useEffect(() => {
    if (typeof localStorage !== "undefined") localStorage.setItem("yy-studio-theme", dark ? "dark" : "light");
  }, [dark]);

  // 常用檢視：載入時從 localStorage 還原，變動時寫回（跳過掛載首次，避免清空既有）。
  useEffect(() => {
    try {
      const raw = localStorage.getItem("yy-studio-saved-views");
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(
            (s): s is { name: string; filters: Filters } =>
              !!s && typeof (s as { name?: unknown }).name === "string" && !!(s as { filters?: unknown }).filters,
          );
          if (valid.length) setSaved(valid);
        }
      }
    } catch {
      /* 忽略損毀的檢視資料 */
    }
  }, []);
  useEffect(() => {
    if (!savedPersistReady.current) {
      savedPersistReady.current = true;
      return;
    }
    try {
      localStorage.setItem("yy-studio-saved-views", JSON.stringify(saved));
    } catch {
      /* 忽略寫入失敗 */
    }
  }, [saved]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!editing) searchRef.current?.focus();
      }
      if (e.key === "Escape" && editing) setEditing(null);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [editing]);

  function showToast(msg: string, undo?: () => void) {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ msg, undo });
    toastTimer.current = setTimeout(() => setToast(null), 7000);
  }

  const cats = useMemo(() => {
    const m = new Map<string, number>();
    for (const w of data) m.set(w.categoryId, (m.get(w.categoryId) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [data]);
  const materials = useMemo(() => {
    const m = new Map<string, number>();
    for (const w of data) for (const mat of w.materials) m.set(mat, (m.get(mat) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [data]);

  const counts = useMemo(
    () => ({
      all: data.length,
      published: data.filter((w) => w.status === "published").length,
      draft: data.filter((w) => w.status === "draft").length,
      archived: data.filter((w) => w.status === "archived").length,
      missing: data.filter((w) => !w.coverImage).length,
    }),
    [data],
  );

  const rows = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    const list = data.filter(
      (w) =>
        (!filters.cat || w.categoryId === filters.cat) &&
        (!filters.mat || w.materials.includes(filters.mat)) &&
        (!filters.state || w.status === filters.state) &&
        (!filters.photo || (filters.photo === "missing" ? !w.coverImage : !!w.coverImage)) &&
        (!q ||
          [w.titleZh, w.subtitleZh ?? "", w.slug, categoryLabel(w.categoryId), w.materials.join(" ")]
            .join(" ")
            .toLowerCase()
            .includes(q)),
    );
    list.sort((a, b) =>
      sort === "name"
        ? a.titleZh.localeCompare(b.titleZh, "zh-Hant")
        : sort === "slug"
          ? a.slug.localeCompare(b.slug)
          : b.updatedAt.localeCompare(a.updatedAt),
    );
    return list;
  }, [data, filters, sort]);

  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const curPage = Math.min(page, pages);
  const visible = rows.slice((curPage - 1) * size, curPage * size);

  function applyView(v: string) {
    setView(v);
    setPage(1);
    setSelected(new Set());
    if (v.startsWith("saved:")) {
      setFilters({ ...saved[+v.split(":")[1]].filters });
      return;
    }
    const f = { ...EMPTY };
    if (v === "published" || v === "draft" || v === "archived") f.state = v;
    if (v === "missing") f.photo = "missing";
    setFilters(f);
  }
  function facet(key: keyof Filters, value: string) {
    setFilters((f) => ({ ...f, [key]: value }));
    setView("custom");
    setPage(1);
    setSelected(new Set());
  }

  async function putWork(id: string, patch: Record<string, unknown>) {
    const res = await fetch(`${API_URL}/api/admin/works/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "x-admin-key": getAdminKey() },
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error("更新失敗");
    return res.json();
  }

  // R2/A：以伺服器資料為準重新載入，回傳明確完整度（完整/不完整/失敗），不只是靜默覆寫。
  async function refetchFromServer(): Promise<RefetchResult> {
    try {
      const all: WorkRow[] = [];
      const seen = new Set<string>();
      let tot = 0;
      let dupes = false;
      let reachedEnd = false;
      for (let p = 1; p <= WORKS_MAX_PAGES; p++) {
        const res = await fetch(`${API_URL}/api/admin/works?limit=${WORKS_PAGE_SIZE}&page=${p}`, {
          headers: { "x-admin-key": getAdminKey() },
          cache: "no-store",
        });
        if (!res.ok) return { status: "failed" };
        const d = await res.json();
        const batch: ApiWork[] = Array.isArray(d.items) ? d.items : [];
        for (const raw of batch) {
          const w = mapApiWork(raw);
          if (!w.id) continue;
          if (seen.has(w.id)) {
            dupes = true; // 跨頁重複 ID＝目錄在變動，分頁不可靠 → 視為不完整
            continue;
          }
          seen.add(w.id);
          all.push(w);
        }
        tot = typeof d.total === "number" ? d.total : all.length;
        if (batch.length < WORKS_PAGE_SIZE || all.length >= tot) {
          reachedEnd = true;
          break;
        }
      }
      const complete = reachedEnd && all.length >= tot && !dupes;
      return { status: complete ? "complete" : "incomplete", works: all, total: tot };
    } catch {
      return { status: "failed" };
    }
  }

  // 套用重讀結果：更新清單與完整度狀態；只有「完整成功」才回 true（才可宣稱已同步）。
  function applyRefetch(r: RefetchResult): boolean {
    if (r.status === "failed") {
      setDataState("error"); // 無法確認 → 鎖批次/匯出並提供重試
      return false;
    }
    setData(r.works);
    setCatalogTotal(r.total);
    setDataState(r.status === "complete" ? "ok" : "truncated");
    return r.status === "complete";
  }

  async function batchStatus(newStatus: Status) {
    if (incomplete || opBusy.current) return; // R4 / 防重入：不完整或有進行中操作時不批次
    const ids = [...selected];
    if (!ids.length) return;
    opBusy.current = true;
    try {
      const prevById = new Map(data.filter((w) => selected.has(w.id)).map((w) => [w.id, w.status] as const));
      setData((d) => d.map((w) => (prevById.has(w.id) ? { ...w, status: newStatus } : w)));
      setSelected(new Set());

      const results = await runLimited(ids, BATCH_CONCURRENCY, (id) =>
        putWork(id, { status: newStatus }).then(() => undefined),
      );
      const okCount = results.filter((r) => r.status === "fulfilled").length;
      const failIds = ids.filter((_, i) => results[i].status === "rejected");

      if (failIds.length) {
        // 先就地還原失敗者，再向伺服器重讀為準；依重讀是否「完整成功」誠實回報。
        setData((d) =>
          d.map((w) => (failIds.includes(w.id) && prevById.has(w.id) ? { ...w, status: prevById.get(w.id)! } : w)),
        );
        const synced = applyRefetch(await refetchFromServer());
        showToast(
          synced
            ? `${okCount} 筆更新成功、${failIds.length} 筆失敗；已與伺服器同步`
            : `${okCount} 筆成功、${failIds.length} 筆失敗；無法重新同步、狀態不確定，已鎖定批次與匯出，請重新載入`,
        );
        return;
      }

      // 全部成功 → 提供整批復原（復原同樣防重入、以重讀收尾、依結果誠實回報）。
      const undoList = ids
        .filter((_, i) => results[i].status === "fulfilled")
        .map((id) => ({ id, status: prevById.get(id)! }));
      showToast(`已將 ${okCount} 筆設為「${statusNames[newStatus]}」`, async () => {
        if (opBusy.current) return;
        opBusy.current = true;
        try {
          setData((d) => {
            const m = new Map(undoList.map((u) => [u.id, u.status] as const));
            return d.map((w) => (m.has(w.id) ? { ...w, status: m.get(w.id)! } : w));
          });
          const undoRes = await runLimited(undoList, BATCH_CONCURRENCY, (u) =>
            putWork(u.id, { status: u.status }).then(() => undefined),
          );
          const undoFail = undoList.filter((_, i) => undoRes[i].status === "rejected");
          if (undoFail.length) {
            const synced = applyRefetch(await refetchFromServer());
            showToast(
              synced
                ? `復原時 ${undoFail.length} 筆失敗；已與伺服器同步`
                : `復原時 ${undoFail.length} 筆失敗、無法重新同步，請重新載入確認`,
            );
          }
        } finally {
          opBusy.current = false;
        }
      });
    } finally {
      opBusy.current = false;
    }
  }

  function toggleSel(id: string, on: boolean) {
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  }
  function togglePage(on: boolean) {
    setSelected((s) => {
      const n = new Set(s);
      for (const w of visible) if (on) n.add(w.id);
        else n.delete(w.id);
      return n;
    });
  }

  function exportCsv() {
    if (incomplete) return; // R4：資料不完整時不做完整目錄匯出，避免匯出殘缺清單
    const head = ["Slug", "名稱", "分類", "材質", "狀態", "價格模式", "價格", "封面", "更新"];
    const esc = (v: unknown) => '"' + String(Array.isArray(v) ? v.join("、") : v ?? "").replace(/^[=+\-@]/, "'$&").replaceAll('"', '""') + '"';
    const body = rows.map((w) =>
      [
        esc(w.slug),
        esc(w.titleZh),
        esc(categoryLabel(w.categoryId)),
        esc(w.materials),
        esc(statusNames[w.status]),
        esc(kindNames[w.priceType]),
        esc(formatPrice(w)),
        esc(w.coverImage ? "已上傳" : "待補"),
        esc(w.updatedAt),
      ].join(","),
    );
    const csv = "﻿" + [head.join(","), ...body].join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "yongyu-works.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`已匯出 ${rows.length} 筆作品`);
  }

  function logout() {
    document.cookie = "admin_key=; path=/; max-age=0";
    router.push("/admin/login");
  }

  const navItems = (
    <>
      <div className="navgroup">
        <div className="navlabel">工作空間</div>
        <Link href="/admin" className="navitem">
          <Icon n="home" />
          營運總覽
        </Link>
        <button className="navitem active" aria-current="page">
          <Icon n="archive" />
          作品管理
        </button>
        <button className="navitem" disabled>
          <Icon n="image" />
          媒體資產庫 <small>規劃</small>
        </button>
        <button className="navitem" disabled>
          <Icon n="layers" />
          分類與標籤 <small>規劃</small>
        </button>
      </div>
      <div className="navgroup">
        <div className="navlabel">客戶與工坊</div>
        <Link href="/admin/inquiries" className="navitem">
          <Icon n="message" />
          詢價案件
        </Link>
        <button className="navitem" disabled>
          <Icon n="users" />
          客戶檔案 <small>規劃</small>
        </button>
      </div>
      <div className="navgroup">
        <div className="navlabel">品牌營運</div>
        <Link href="/admin/campaigns" className="navitem">
          <Icon n="flag" />
          活動管理
        </Link>
        <button className="navitem" disabled>
          <Icon n="settings" />
          系統與權限 <small>規劃</small>
        </button>
      </div>
    </>
  );

  const views: [string, string][] = [
    ["all", "所有作品"],
    ["published", "已發佈"],
    ["draft", "草稿"],
    ["missing", "待補封面"],
    ["archived", "已封存"],
    ...saved.map((s, i): [string, string] => [`saved:${i}`, s.name]),
  ];
  const libTitle = filters.cat ? categoryLabel(filters.cat) : views.find((v) => v[0] === view)?.[1] ?? "篩選結果";

  const summaryCards: [string, string, number, string, string][] = [
    ["all", "所有作品", counts.all, "完整作品檔案", "archive"],
    ["published", "已發佈", counts.published, "展示於官網", "check"],
    ["draft", "待整理草稿", counts.draft, "尚未公開", "file"],
    ["missing", "待補封面", counts.missing, "需上傳實拍照", "image"],
  ];

  return (
    <div className={`yy-studio${dark ? " dark" : ""}`}>
      <div className="shell">
        <aside className="side" aria-label="主要導覽">
          <Link href="/admin" className="brand">
            <div className="monogram" aria-label="YY">
              YY
            </div>
            <div>
              <strong>永裕工藝</strong>
              <small>ATELIER OFFICE</small>
            </div>
          </Link>
          {navItems}
          <div className="navfoot">
            <button className="navitem" onClick={() => setDark((v) => !v)}>
              <Icon n="sun" />
              切換工作色調
            </button>
            <button className="navitem" onClick={logout}>
              <Icon n="x" />
              登出
            </button>
            <div className="note">
              作品檔案室 · 正式資料
              <br />
              操作即時寫入資料庫
            </div>
          </div>
        </aside>

        <main className="main">
          <header className="top">
            <div className="breadcrumb">
              <span>YY</span>
              <span>／</span>
              <span>商品管理</span>
              <span>／</span>
              <b>作品檔案室</b>
            </div>
            <div className="topright">
              <button className="iconbtn ghost" onClick={() => setDark((v) => !v)} title="切換亮暗色" aria-label="切換亮暗色">
                <Icon n="sun" />
              </button>
              <button onClick={logout}>登出</button>
            </div>
          </header>

          <div className="content">
            <section className="heading">
              <div>
                <div className="eyebrow">THE WORKS ARCHIVE</div>
                <h1 className="serif">作品檔案室</h1>
                <p>讓每一件作品，有跡可循。以分類、材質與發佈狀態管理珠寶檔案。</p>
              </div>
              <div className="actions">
                <button onClick={exportCsv} disabled={incomplete} title={incomplete ? "資料未完整載入，暫停用匯出" : undefined}>
                  <Icon n="download" />
                  匯出結果
                </button>
                <Link href="/admin/works/new" className="addbtn">
                  <Icon n="plus" />
                  新增作品
                </Link>
              </div>
            </section>

            {dataState === "error" && (
              <div className="loaderr" role="alert">
                <div>
                  <strong>無法確認作品資料是否最新</strong>
                  <span>後端連線或權限異常、或重新同步失敗，下方清單可能不是最新或完整內容。批次管理與匯出已暫停用，請重新載入確認。</span>
                </div>
                <button onClick={() => { if (typeof window !== "undefined") window.location.reload(); }}>重新載入</button>
              </div>
            )}

            {dataState === "truncated" && (
              <div className="loaderr warn" role="alert">
                <div>
                  <strong>作品數量超過單次載入上限</strong>
                  <span>
                    目前目錄約 {catalogTotal.toLocaleString("zh-TW")} 筆，僅載入前{" "}
                    {data.length.toLocaleString("zh-TW")} 筆（非完整目錄）。為避免誤判，批次管理與匯出已暫停用；萬筆級的伺服器端搜尋與分頁將另案處理。
                  </span>
                </div>
                <button onClick={() => { if (typeof window !== "undefined") window.location.reload(); }}>重新載入</button>
              </div>
            )}

            <div className="summary">
              {summaryCards.map(([v, label, n, hint, ic]) => (
                <button key={v} className={view === v ? "active" : ""} onClick={() => applyView(v)} aria-pressed={view === v}>
                  <span className="label">
                    {label}
                    <span className="key">
                      <Icon n={ic} />
                    </span>
                  </span>
                  <div className="metric">{n.toLocaleString("zh-TW")}</div>
                  <div className="hint">{hint}</div>
                </button>
              ))}
            </div>

            <div className="workspace">
              <aside className="taxonomy">
                <h2>作品分類</h2>
                <div>
                  <button className={`treeitem${!filters.cat ? " active" : ""}`} onClick={() => facet("cat", "")}>
                    <Icon n="folder" />
                    全部分類
                    <span className="count">{data.length}</span>
                  </button>
                  {cats.map(([id, n]) => (
                    <button key={id} className={`treeitem${filters.cat === id ? " active" : ""}`} onClick={() => facet("cat", id)}>
                      <Icon n="folder" />
                      {categoryLabel(id)}
                      <span className="count">{n}</span>
                    </button>
                  ))}
                </div>
                <div className="eyebrow">材質索引</div>
                <div>
                  {materials.length === 0 && <p className="small muted" style={{ padding: "4px 7px" }}>尚無材質資料</p>}
                  {materials.map(([m, n]) => (
                    <button key={m} className={`treeitem${filters.mat === m ? " active" : ""}`} onClick={() => facet("mat", m)}>
                      {m}
                      <span className="count">{n}</span>
                    </button>
                  ))}
                </div>
                <div className="eyebrow">常用檢視</div>
                <div>
                  {saved.length === 0 ? (
                    <p className="small muted" style={{ padding: "4px 7px 8px", lineHeight: 1.7 }}>可將常用篩選條件儲存為檢視（記住於此瀏覽器）。</p>
                  ) : (
                    saved.map((s, i) => (
                      <div key={i} className="savedrow">
                        <button className={`treeitem${view === `saved:${i}` ? " active" : ""}`} style={{ flex: 1 }} onClick={() => applyView(`saved:${i}`)}>
                          <Icon n="bookmark" />
                          {s.name}
                        </button>
                        <button
                          className="iconbtn ghost delview"
                          aria-label={`刪除檢視「${s.name}」`}
                          title="刪除此檢視"
                          onClick={() => {
                            setSaved((sv) => sv.filter((_, j) => j !== i));
                            if (view.startsWith("saved:")) applyView("all");
                          }}
                        >
                          <Icon n="x" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </aside>

              <section className="library" aria-label="作品清單">
                <div className="libtop">
                  <div className="libtitle">
                    <h2>{libTitle}</h2>
                    <button
                      className="ghost"
                      onClick={() => {
                        const name = window.prompt("為目前的搜尋與篩選取個名稱：")?.trim();
                        if (!name) return;
                        setSaved((s) => [...s, { name, filters: { ...filters } }]);
                        setView(`saved:${saved.length}`);
                        showToast("已儲存檢視（記住於此瀏覽器）");
                      }}
                    >
                      <Icon n="bookmark" />
                      儲存檢視
                    </button>
                  </div>
                  <div className="views">
                    {views.map(([v, l]) => (
                      <button key={v} className={`view${view === v ? " active" : ""}`} onClick={() => applyView(v)} aria-pressed={view === v}>
                        {l}
                      </button>
                    ))}
                  </div>
                  <div className="toolbar">
                    <label className="search">
                      <Icon n="search" />
                      <input
                        ref={searchRef}
                        aria-label="搜尋作品"
                        placeholder="名稱、Slug、材質、分類…"
                        autoComplete="off"
                        value={filters.q}
                        onChange={(e) => {
                          const v = e.target.value;
                          setFilters((f) => ({ ...f, q: v }));
                          setView("custom");
                          setPage(1);
                        }}
                      />
                      <kbd>Ctrl K</kbd>
                    </label>
                    <button className="iconbtn" aria-pressed={mode === "list"} onClick={() => setMode("list")} aria-label="列表檢視" title="列表檢視" style={mode === "list" ? { borderColor: "var(--gold)" } : undefined}>
                      <Icon n="list" />
                    </button>
                    <button className="iconbtn" aria-pressed={mode === "grid"} onClick={() => setMode("grid")} aria-label="圖廊檢視" title="圖廊檢視" style={mode === "grid" ? { borderColor: "var(--gold)" } : undefined}>
                      <Icon n="grid" />
                    </button>
                    <button aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)}>
                      <Icon n="filter" />
                      篩選
                    </button>
                  </div>
                  {showFilters && (
                    <div className="filterbar">
                      <select aria-label="分類" value={filters.cat} onChange={(e) => facet("cat", e.target.value)}>
                        <option value="">所有分類</option>
                        {cats.map(([id]) => (
                          <option key={id} value={id}>
                            {categoryLabel(id)}
                          </option>
                        ))}
                      </select>
                      <select aria-label="材質" value={filters.mat} onChange={(e) => facet("mat", e.target.value)}>
                        <option value="">所有材質</option>
                        {materials.map(([m]) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                      <select aria-label="發佈狀態" value={filters.state} onChange={(e) => facet("state", e.target.value)}>
                        <option value="">所有狀態</option>
                        <option value="published">已發佈</option>
                        <option value="draft">草稿</option>
                        <option value="archived">已封存</option>
                      </select>
                      <select aria-label="封面狀態" value={filters.photo} onChange={(e) => facet("photo", e.target.value)}>
                        <option value="">全部封面</option>
                        <option value="missing">待補封面</option>
                        <option value="ready">已有封面</option>
                      </select>
                      <button className="ghost" onClick={() => applyView("all")}>
                        重設
                      </button>
                    </div>
                  )}
                </div>

                <div className="results">
                  <span role="status">
                    <strong>{total.toLocaleString("zh-TW")} 筆作品</strong>
                    {total ? `顯示 ${(curPage - 1) * size + 1}–${Math.min(curPage * size, total)}` : "沒有符合條件的結果"}
                  </span>
                  <label>
                    排序{" "}
                    <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="排序">
                      <option value="latest">最近更新</option>
                      <option value="name">名稱</option>
                      <option value="slug">Slug</option>
                    </select>
                  </label>
                </div>

                {selected.size > 0 && (
                  <div className="batch">
                    <strong>已選 {selected.size} 筆</strong>
                    <button onClick={() => batchStatus("draft")} disabled={incomplete}>設為草稿</button>
                    <button onClick={() => batchStatus("published")} disabled={incomplete}>設為發佈</button>
                    <button onClick={() => batchStatus("archived")} disabled={incomplete}>批次封存</button>
                    <button onClick={() => setSelected(new Set())}>取消選取</button>
                    {incomplete && <span className="small muted">資料未完整載入，批次操作已暫停用</span>}
                  </div>
                )}

                {total === 0 ? (
                  <div className="empty">
                    <Icon n="search" />
                    <h2>找不到符合條件的作品</h2>
                    <p>試試較短的關鍵字，或移除材質 / 分類篩選。</p>
                    <button onClick={() => applyView("all")}>清除篩選</button>
                  </div>
                ) : mode === "list" ? (
                  <div className="tablewrap">
                    <table>
                      <thead>
                        <tr>
                          <th>
                            <input
                              className="check"
                              type="checkbox"
                              aria-label="選取目前頁面"
                              checked={visible.length > 0 && visible.every((w) => selected.has(w.id))}
                              onChange={(e) => togglePage(e.target.checked)}
                            />
                          </th>
                          <th>作品 / Slug</th>
                          <th>分類 / 材質</th>
                          <th>狀態</th>
                          <th>價格模式</th>
                          <th>封面</th>
                          <th>更新</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visible.map((w) => (
                          <tr key={w.id}>
                            <td>
                              <input
                                className="check"
                                type="checkbox"
                                aria-label={`選取 ${w.titleZh}`}
                                checked={selected.has(w.id)}
                                onChange={(e) => toggleSel(w.id, e.target.checked)}
                              />
                            </td>
                            <td>
                              <div className="work">
                                <Thumb w={w} />
                                <button onClick={() => setEditing(w)}>
                                  <strong>
                                    {w.titleZh}
                                    {w.isFeatured && (
                                      <span className="key" title="精選" style={{ marginLeft: 5 }}>
                                        <Icon n="star" />
                                      </span>
                                    )}
                                  </strong>
                                  <span className="code">{w.slug}</span>
                                </button>
                              </div>
                            </td>
                            <td>
                              {categoryLabel(w.categoryId)}
                              <span className="code">{w.materials.join("、") || "—"}</span>
                            </td>
                            <td>
                              <span className={`status ${w.status}`}>{statusNames[w.status]}</span>
                            </td>
                            <td>
                              {kindNames[w.priceType]}
                              <span className="code">
                                {formatPrice(w)}
                                {priceIncomplete(w) && (
                                  <span className="pricewarn" title="此價格模式尚未在完整編輯填寫金額，前台不會顯示價格">
                                    未設金額
                                  </span>
                                )}
                              </span>
                            </td>
                            <td>
                              <span className={`media ${w.coverImage ? "ok" : "missing"}`}>{w.coverImage ? "已上傳" : "待補封面"}</span>
                            </td>
                            <td className="muted">{w.updatedAt.slice(5, 10).replace("-", "/")}</td>
                            <td>
                              <button className="ghost iconbtn" onClick={() => setEditing(w)} aria-label={`快速編輯 ${w.titleZh}`} title="快速編輯">
                                <Icon n="arrow" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="gridview">
                    {visible.map((w) => (
                      <article key={w.id} className="workcard">
                        <Thumb w={w} />
                        <div className="cardline">
                          <span className={`status ${w.status}`}>{statusNames[w.status]}</span>
                          <input
                            className="check"
                            type="checkbox"
                            aria-label={`選取 ${w.titleZh}`}
                            checked={selected.has(w.id)}
                            onChange={(e) => toggleSel(w.id, e.target.checked)}
                          />
                        </div>
                        <button className="open" onClick={() => setEditing(w)}>
                          {w.titleZh}
                          <Icon n="arrow" />
                        </button>
                        <span className="code">{w.slug}</span>
                        <div className="caption">
                          {categoryLabel(w.categoryId)} · {w.materials.join("、") || "—"}
                        </div>
                        <span className={`media ${w.coverImage ? "ok" : "missing"}`}>{w.coverImage ? "已有封面" : "待補封面"}</span>
                      </article>
                    ))}
                  </div>
                )}

                {total > 0 && (
                  <div className="pagination">
                    <label>
                      每頁{" "}
                      <select
                        value={size}
                        onChange={(e) => {
                          setSize(+e.target.value);
                          setPage(1);
                        }}
                        aria-label="每頁筆數"
                      >
                        {[8, 12, 24, 48].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>{" "}
                      筆
                    </label>
                    <div className="pages">
                      <button aria-label="上一頁" disabled={curPage === 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                        ‹
                      </button>
                      {[...new Set([1, Math.max(1, curPage - 1), curPage, Math.min(pages, curPage + 1), pages])]
                        .sort((a, b) => a - b)
                        .map((n, i, arr) => (
                          <span key={n} style={{ display: "contents" }}>
                            {i > 0 && n - arr[i - 1] > 1 && <span>…</span>}
                            <button className={n === curPage ? "active" : ""} aria-current={n === curPage ? "page" : undefined} onClick={() => setPage(n)}>
                              {n}
                            </button>
                          </span>
                        ))}
                      <button aria-label="下一頁" disabled={curPage === pages} onClick={() => setPage((p) => Math.min(pages, p + 1))}>
                        ›
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </div>

            <p className="footnote">
              縮圖標示「示意」者為線稿識別符號，代表該作品尚未上傳封面照片；其餘為實際上傳的作品照片。狀態、精選與封存變更會即時寫入資料庫（封存為可還原的軟刪除）。完整欄位、描述、定價與多視角圖片請用「完整編輯」。
            </p>
          </div>
        </main>
      </div>

      {editing && (
        <QuickEditDrawer
          work={editing}
          onClose={() => setEditing(null)}
          onSave={async (patch) => {
            const before = editing;
            if (!before || opBusy.current) return;
            opBusy.current = true;
            const next = { ...before, ...patch } as WorkRow;
            setData((d) => d.map((w) => (w.id === before.id ? next : w)));
            setEditing(null);
            try {
              await putWork(before.id, patch);
              opBusy.current = false;
              showToast("已儲存變更", async () => {
                if (opBusy.current) return;
                opBusy.current = true;
                // B：只復原實際改動過的欄位（patch 的鍵），不含 priceType。
                const restore: Record<string, unknown> = {
                  titleZh: before.titleZh,
                  subtitleZh: before.subtitleZh ?? "",
                  categoryId: before.categoryId,
                  materials: before.materials,
                  status: before.status,
                  isAvailable: before.isAvailable,
                  isFeatured: before.isFeatured,
                };
                const undoPatch: Record<string, unknown> = {};
                for (const k of Object.keys(patch)) if (k in restore) undoPatch[k] = restore[k];
                setData((d) => d.map((w) => (w.id === before.id ? before : w)));
                try {
                  await putWork(before.id, undoPatch);
                  opBusy.current = false;
                } catch {
                  // 復原結果不確定 → 以伺服器資料為準重讀，不虛稱已還原。
                  const synced = applyRefetch(await refetchFromServer());
                  showToast(synced ? "已與伺服器同步" : "還原結果不確定、無法重新同步，請重新載入確認");
                  opBusy.current = false;
                }
              });
            } catch {
              // 儲存結果不確定（可能已寫入）→ 重讀為準，而非盲目還原。
              const synced = applyRefetch(await refetchFromServer());
              showToast(synced ? "儲存失敗，已與伺服器同步" : "儲存結果不確定、無法重新同步，請重新載入確認");
              opBusy.current = false;
            }
          }}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          <span>{toast.msg}</span>
          {toast.undo && (
            <button
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
            >
              復原
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function QuickEditDrawer({
  work,
  onClose,
  onSave,
}: {
  work: WorkRow;
  onClose: () => void;
  onSave: (patch: Record<string, unknown>) => void;
}) {
  const [titleZh, setTitleZh] = useState(work.titleZh);
  const [subtitleZh, setSubtitleZh] = useState(work.subtitleZh ?? "");
  const [categoryId, setCategoryId] = useState(work.categoryId);
  const [materialsText, setMaterialsText] = useState(work.materials.join("、"));
  const [status, setStatus] = useState<Status>(work.status);
  const [isAvailable, setIsAvailable] = useState(work.isAvailable);
  const [isFeatured, setIsFeatured] = useState(work.isFeatured);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  const catOptions = useMemo(() => {
    const base = CATEGORY_OPTIONS;
    if (base.some((o) => o.id === work.categoryId)) return base;
    return [{ id: work.categoryId, label: categoryLabel(work.categoryId) }, ...base];
  }, [work.categoryId]);

  // 價格模式需要金額卻未填 → 提示去完整編輯填寫（此處不可改價格模式）。
  const priceWarn = priceIncomplete(work);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!titleZh.trim()) {
      titleRef.current?.focus();
      return;
    }
    const materials = materialsText
      .split(/[、,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    onSave({
      titleZh: titleZh.trim(),
      subtitleZh: subtitleZh.trim(),
      categoryId,
      materials,
      status,
      isAvailable,
      isFeatured,
    });
  }

  return (
    <>
      <div className="overlay" onClick={onClose} />
      <section className="drawer" role="dialog" aria-modal="true" aria-label={`編輯 ${work.titleZh}`}>
        <div className="drawerhead">
          <div>
            <div className="eyebrow">{work.slug}</div>
            <h2 className="serif">{work.titleZh}</h2>
          </div>
          <button className="iconbtn" onClick={onClose} aria-label="關閉">
            <Icon n="x" />
          </button>
        </div>
        <div className="drawerbody">
          <div className="preview">
            <Thumb w={work} />
            <div>
              <h3>作品素材</h3>
              <p className="small muted">
                {work.coverImage ? "已上傳封面照片" : "尚未上傳封面（清單顯示示意線稿）"}
                <br />
                上傳與多視角圖片在「完整編輯」。
              </p>
              <Link href={`/admin/works/${work.id}/edit`} className="editlink">
                完整編輯（含圖片、描述、定價）
                <Icon n="arrow" />
              </Link>
            </div>
          </div>
          <h3 className="formtitle">基本資料</h3>
          <form id="yy-editform" className="form" onSubmit={submit}>
            <label className="full">
              作品名稱
              <input ref={titleRef} required value={titleZh} maxLength={80} onChange={(e) => setTitleZh(e.target.value)} placeholder="輸入作品名稱" />
            </label>
            <label className="full">
              副標題
              <input value={subtitleZh} maxLength={120} onChange={(e) => setSubtitleZh(e.target.value)} placeholder="（選填）" />
            </label>
            <label>
              主要分類
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                {catOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              價格模式
              <select value={work.priceType} disabled aria-readonly="true">
                {Object.entries(kindNames).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <span className="fieldhint">
                價格模式與金額統一於「完整編輯」調整（目前：{kindNames[work.priceType]}，{formatPrice(work)}）
                {priceWarn && "；此模式尚未設定金額，前台不會顯示價格"}
              </span>
            </label>
            <label>
              發佈狀態
              <select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
                {Object.entries(statusNames).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              上架販售
              <select value={isAvailable ? "1" : "0"} onChange={(e) => setIsAvailable(e.target.value === "1")}>
                <option value="1">是</option>
                <option value="0">否</option>
              </select>
            </label>
            <label className="full">
              材質（以「、」或逗號分隔）
              <input value={materialsText} onChange={(e) => setMaterialsText(e.target.value)} placeholder="例如：18K 黃金、鉑金 Pt950" />
            </label>
            <label className="full">
              <span style={{ display: "inline-flex", gap: 7, alignItems: "center" }}>
                <input type="checkbox" className="check" checked={isFeatured} onChange={(e) => setIsFeatured(e.target.checked)} />
                設為精選（首頁 / 精選區顯示）
              </span>
            </label>
          </form>
          <div className="callout">
            <strong>說明</strong>
            <br />
            作品名稱必填。此處儲存即寫入資料庫；描述、故事、定價金額、SEO 與多視角圖片等完整欄位請用「完整編輯」。
          </div>
        </div>
        <div className="drawerfoot">
          <button onClick={onClose}>取消</button>
          <button className="primary" type="submit" form="yy-editform">
            儲存變更
          </button>
        </div>
      </section>
    </>
  );
}
