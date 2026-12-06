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
