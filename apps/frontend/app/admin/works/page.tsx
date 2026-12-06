import { cookies } from "next/headers";
import WorksArchive, { type WorkRow } from "./_components/WorksArchive";
import "./works-archive.css";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

export const dynamic = "force-dynamic";

interface ApiWork {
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
const PAGE_SIZE = 100;
const MAX_PAGES = 30; // 安全上限：最多抓 3000 筆，避免異常時無限分頁

function num(v: number | string | null | undefined): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export default async function AdminWorksPage() {
  const cookieStore = await cookies();
  const adminKey = cookieStore.get("admin_key")?.value ?? "";

  // 分頁抓齊所有作品（後端單頁上限 100），讓搜尋/篩選涵蓋整個目錄而非前 100 筆。
  const items: ApiWork[] = [];
  let loadError = false;
  try {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const res = await fetch(`${API_URL}/api/admin/works?limit=${PAGE_SIZE}&page=${page}`, {
        headers: { "x-admin-key": adminKey },
        cache: "no-store",
      });
      if (!res.ok) {
        loadError = true;
        break;
      }
      const data = await res.json();
      const batch = Array.isArray(data.items) ? (data.items as ApiWork[]) : [];
      items.push(...batch);
      const total = typeof data.total === "number" ? data.total : items.length;
      if (batch.length < PAGE_SIZE || items.length >= total) break;
    }
  } catch {
    loadError = true; // 後端無法連線
  }

  const works: WorkRow[] = items.map((w) => ({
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
  }));

  return <WorksArchive initialWorks={works} loadError={loadError} />;
}
