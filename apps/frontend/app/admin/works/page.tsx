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
  isAvailable?: boolean;
  isFeatured?: boolean;
  coverImage?: string;
  updatedAt?: string;
}

const STATUSES = ["draft", "published", "archived"] as const;
const PRICE_TYPES = ["fixed", "range", "inquiry"] as const;

export default async function AdminWorksPage() {
  const cookieStore = await cookies();
  const adminKey = cookieStore.get("admin_key")?.value ?? "";

  let items: ApiWork[] = [];
  try {
    const res = await fetch(`${API_URL}/api/admin/works?limit=100`, {
      headers: { "x-admin-key": adminKey },
      cache: "no-store",
    });
    if (res.ok) {
      const data = await res.json();
      items = Array.isArray(data.items) ? (data.items as ApiWork[]) : [];
    }
  } catch {
    // backend unreachable — render empty archive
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
    isAvailable: Boolean(w.isAvailable),
    isFeatured: Boolean(w.isFeatured),
    coverImage: String(w.coverImage ?? ""),
    updatedAt: String(w.updatedAt ?? ""),
  }));

  return <WorksArchive initialWorks={works} />;
}
