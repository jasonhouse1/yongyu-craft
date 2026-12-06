// 作品資料映射：前端 server component 與 client 端重新取得資料共用，確保欄位強制轉型一致。

export type WorkRow = {
  id: string;
  slug: string;
  titleZh: string;
  subtitleZh?: string;
  categoryId: string;
  materials: string[];
  status: "draft" | "published" | "archived";
  priceType: "fixed" | "range" | "inquiry";
  isAvailable: boolean;
  isFeatured: boolean;
  coverImage: string;
  updatedAt: string;
  price?: number;
  priceMin?: number;
  priceMax?: number;
  currency: string;
};

export interface ApiWork {
  id?: string;
  slug?: string;
  titleZh?: string;
  subtitleZh?: string | null;
  categoryId?: string;
  materials?: unknown;
  status?: string;
  priceType?: string;
  price?: number | string | null;
  priceMin?: number | string | null;
  priceMax?: number | string | null;
  currency?: string;
  isAvailable?: boolean;
  isFeatured?: boolean;
  coverImage?: string;
  updatedAt?: string;
}

const STATUSES = ["draft", "published", "archived"] as const;
const PRICE_TYPES = ["fixed", "range", "inquiry"] as const;

export const WORKS_PAGE_SIZE = 100;
export const WORKS_MAX_PAGES = 30; // 安全上限：最多抓 3000 筆，避免異常時無限分頁

function num(v: number | string | null | undefined): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export type LoadResult =
  | { status: "complete"; works: WorkRow[]; total: number }
  | { status: "incomplete"; works: WorkRow[]; total: number; reason: string }
  | { status: "failed"; reason: string };

/**
 * 分頁抓齊所有作品的唯一來源，初始載入（server）與重新同步（client）共用。
 * fail-closed：任何無法確認「完整」的情況都不回 complete。
 * - fetchPage 擲錯 / 回非物件 / items 非陣列 → failed
 * - total 非「非負整數」或跨頁變動、ID 缺失/重複、筆數與 total 不符、超過載入上限 → incomplete
 * - 僅在完整讀到結尾且筆數與 total 精確相符時 → complete
 * 不改後端 API/schema；僅做前端完整性驗證。
 */
export async function loadAllWorks(
  fetchPage: (page: number, limit: number) => Promise<unknown>,
): Promise<LoadResult> {
  const all: WorkRow[] = [];
  const seen = new Set<string>();
  let total: number | null = null;

  for (let page = 1; page <= WORKS_MAX_PAGES; page++) {
    let data: unknown;
    try {
      data = await fetchPage(page, WORKS_PAGE_SIZE);
    } catch {
      return { status: "failed", reason: "fetch-error" };
    }
    if (!data || typeof data !== "object") return { status: "failed", reason: "bad-response" };
    const rec = data as Record<string, unknown>;

    if (!Array.isArray(rec.items)) return { status: "failed", reason: "items-not-array" };
    const items = rec.items as unknown[];

    const t = rec.total;
    if (typeof t !== "number" || !Number.isInteger(t) || t < 0) {
      return { status: "incomplete", works: all, total: all.length, reason: "bad-total" };
    }
    if (total === null) total = t;
    else if (t !== total) return { status: "incomplete", works: all, total, reason: "total-changed" };

    // 單頁不得超過請求上限，否則回應畸形。
    if (items.length > WORKS_PAGE_SIZE) {
      return { status: "incomplete", works: all, total, reason: "oversized-page" };
    }

    for (const raw of items) {
      // 映射前 fail-closed：row 必須是非 null 物件、id 必須是非空白字串。
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return { status: "incomplete", works: all, total, reason: "bad-item" };
      }
      const idRaw = (raw as { id?: unknown }).id;
      if (typeof idRaw !== "string" || idRaw.trim() === "") {
        return { status: "incomplete", works: all, total, reason: "invalid-id" };
      }
      let w: WorkRow;
      try {
        w = mapApiWork(raw as ApiWork);
      } catch {
        return { status: "incomplete", works: all, total, reason: "map-error" };
      }
      if (seen.has(w.id)) return { status: "incomplete", works: all, total, reason: "duplicate-id" };
      seen.add(w.id);
      all.push(w);
    }

    // 未滿一頁＝最後一頁：筆數必須與 total 精確相符，否則資料有缺口。
    if (items.length < WORKS_PAGE_SIZE) {
      return all.length === total
        ? { status: "complete", works: all, total }
        : { status: "incomplete", works: all, total, reason: "count-mismatch" };
    }
    // 滿頁且已達 total：同樣要求精確相符。
    if (all.length >= total) {
      return all.length === total
        ? { status: "complete", works: all, total }
        : { status: "incomplete", works: all, total, reason: "count-mismatch" };
    }
  }

  // 迴圈用盡仍未讀完 → 超過單次載入上限。
  return { status: "incomplete", works: all, total: total ?? all.length, reason: "over-limit" };
}

export function mapApiWork(w: ApiWork): WorkRow {
  return {
    id: String(w.id ?? ""),
    slug: String(w.slug ?? ""),
    titleZh: String(w.titleZh ?? ""),
    subtitleZh: w.subtitleZh ?? undefined,
    categoryId: String(w.categoryId ?? ""),
    materials: Array.isArray(w.materials) ? w.materials.map((m) => String(m)) : [],
    status: (STATUSES as readonly string[]).includes(w.status ?? "")
      ? (w.status as WorkRow["status"])
      : "draft",
    priceType: (PRICE_TYPES as readonly string[]).includes(w.priceType ?? "")
      ? (w.priceType as WorkRow["priceType"])
      : "inquiry",
    price: num(w.price),
    priceMin: num(w.priceMin),
    priceMax: num(w.priceMax),
    currency: w.currency ? String(w.currency) : "TWD",
    isAvailable: Boolean(w.isAvailable),
    isFeatured: Boolean(w.isFeatured),
    coverImage: String(w.coverImage ?? ""),
    updatedAt: String(w.updatedAt ?? ""),
  };
}

/** 快速編輯可改的欄位（刻意不含 priceType——價格模式與金額統一由完整編輯處理，R3）。 */
export const QUICK_EDIT_FIELDS = [
  "titleZh",
  "subtitleZh",
  "categoryId",
  "materials",
  "status",
  "isAvailable",
  "isFeatured",
] as const;

/**
 * 依「實際改動的欄位鍵」組出復原 payload，只還原這些欄位的原值。
 * priceType 不在可還原集合內 → 永遠不會被還原（符合 R3）。
 */
export function buildUndoPatch(before: WorkRow, changedKeys: string[]): Record<string, unknown> {
  const restorable: Record<string, unknown> = {
    titleZh: before.titleZh,
    subtitleZh: before.subtitleZh ?? "",
    categoryId: before.categoryId,
    materials: before.materials,
    status: before.status,
    isAvailable: before.isAvailable,
    isFeatured: before.isFeatured,
  };
  const out: Record<string, unknown> = {};
  for (const k of changedKeys) {
    if (Object.prototype.hasOwnProperty.call(restorable, k)) out[k] = restorable[k];
  }
  return out;
}

/** 由載入結果決定資料完整度狀態：failed→error（鎖批次/匯出）、incomplete→truncated、complete→ok。 */
export function loadResultToState(r: LoadResult): "ok" | "truncated" | "error" {
  if (r.status === "failed") return "error";
  return r.status === "complete" ? "ok" : "truncated";
}
