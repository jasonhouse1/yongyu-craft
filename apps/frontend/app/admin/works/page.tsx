import { cookies } from "next/headers";
import WorksArchive from "./_components/WorksArchive";
import { mapApiWork, type ApiWork, type WorkRow, WORKS_PAGE_SIZE, WORKS_MAX_PAGES } from "./_components/work-mapping";
import "./works-archive.css";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

export const dynamic = "force-dynamic";

export default async function AdminWorksPage() {
  const cookieStore = await cookies();
  const adminKey = cookieStore.get("admin_key")?.value ?? "";

  // 分頁抓齊所有作品（後端單頁上限 100），讓搜尋/篩選涵蓋整個目錄而非前 100 筆。
  const items: ApiWork[] = [];
  let loadError = false;
  let total = 0;
  try {
    for (let page = 1; page <= WORKS_MAX_PAGES; page++) {
      const res = await fetch(`${API_URL}/api/admin/works?limit=${WORKS_PAGE_SIZE}&page=${page}`, {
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
      total = typeof data.total === "number" ? data.total : items.length;
      if (batch.length < WORKS_PAGE_SIZE || items.length >= total) break;
    }
  } catch {
    loadError = true; // 後端無法連線
  }

  const works: WorkRow[] = items.map(mapApiWork);
  // 超過載入上限（總數 > 已載入）→ 明確標示資料未完整，不冒充完整目錄（R1）。
  const truncated = !loadError && total > works.length;

  return (
    <WorksArchive
      initialWorks={works}
      loadError={loadError}
      truncated={truncated}
      totalCount={total || works.length}
    />
  );
}
