import { cookies } from "next/headers";
import WorksArchive from "./_components/WorksArchive";
import { loadAllWorks, type WorkRow } from "./_components/work-mapping";
import "./works-archive.css";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

export const dynamic = "force-dynamic";

export default async function AdminWorksPage() {
  const cookieStore = await cookies();
  const adminKey = cookieStore.get("admin_key")?.value ?? "";

  // 初始載入與 client 重新同步共用同一個 fail-closed 載入器（loadAllWorks）。
  const result = await loadAllWorks(async (page, limit) => {
    const res = await fetch(`${API_URL}/api/admin/works?limit=${limit}&page=${page}`, {
      headers: { "x-admin-key": adminKey },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  });

  const works: WorkRow[] = result.status === "failed" ? [] : result.works;
  const loadError = result.status === "failed";
  const truncated = result.status === "incomplete";
  const totalCount = result.status === "failed" ? 0 : result.total;

  return (
    <WorksArchive
      initialWorks={works}
      loadError={loadError}
      truncated={truncated}
      totalCount={totalCount}
    />
  );
}
