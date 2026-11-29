"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

type WorkItem = {
  id: string;
  slug: string;
  titleZh: string;
  categoryId: string;
  status: string;
  priceType: string;
  isAvailable: boolean;
  sortOrder: number;
};

const STATUS_COLOR: Record<string, string> = {
  published: "var(--a-ok-fg)",
  draft: "var(--a-draft-fg)",
  archived: "var(--a-text-2)",
};

function getAdminKey(): string {
  if (typeof document === "undefined") return "";
  const m = document.cookie.match(/(?:^|;\s*)admin_key=([^;]*)/);
  return m ? decodeURIComponent(m[1]) : "";
}

export default function WorksTable({ items }: { items: WorkItem[] }) {
  const router = useRouter();
  const [deleting, setDeleting] = useState<string | null>(null);

  async function handleDelete(work: WorkItem) {
    if (!confirm(`確認刪除「${work.titleZh}」？此操作不可逆。`)) return;
    setDeleting(work.id);
    try {
      const res = await fetch(`${API_URL}/api/admin/works/${work.id}`, {
        method: "DELETE",
        headers: { "x-admin-key": getAdminKey() },
      });
      if (!res.ok) throw new Error("刪除失敗");
      router.refresh();
    } catch {
      alert("刪除失敗，請重試");
    } finally {
      setDeleting(null);
    }
  }

  if (items.length === 0) {
    return <div className="admin-table-container admin-empty">尚無作品</div>;
  }

  return (
    <div className="admin-table-container">
      <table className="admin-table" style={{ fontSize: 13 }}>
        <thead>
          <tr>
            {["標題 / Slug", "分類", "狀態", "價格類型", ""].map((h) => (
              <th key={h} style={h === "" ? { textAlign: "right" } : undefined}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((work) => (
            <tr key={work.id}>
              <td>
                <div style={{ color: "#E8ECF0" }}>{work.titleZh}</div>
                <div style={{ color: "#9A9590", fontSize: 11, marginTop: 2 }}>
                  {work.slug}
                </div>
              </td>
              <td style={{ color: "#E8ECF0" }}>
                {work.categoryId}
              </td>
              <td style={{ padding: "12px 16px" }}>
                <span
                  style={{
                    color: STATUS_COLOR[work.status] ?? "var(--a-text-2)",
                    fontSize: 11,
                    background: "rgba(255,255,255,0.04)",
                    padding: "2px 8px",
                    borderRadius: 4,
                  }}
                >
                  {work.status}
                </span>
              </td>
              <td style={{ color: "#E8ECF0" }}>
                {work.priceType}
              </td>
              <td style={{ textAlign: "right" }}>
                <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                  <a
                    href={`/admin/works/${work.id}/edit`}
                    style={{
                      padding: "4px 10px",
                      background: "transparent",
                      border: "1px solid #333",
                      borderRadius: 4,
                      color: "var(--a-text-2)",
                      fontSize: 12,
                      textDecoration: "none",
                    }}
                  >
                    編輯
                  </a>
                  <button
                    onClick={() => handleDelete(work)}
                    disabled={deleting === work.id}
                    style={{
                      padding: "4px 10px",
                      background: "transparent",
                      border: "1px solid #333",
                      borderRadius: 4,
                      color: deleting === work.id ? "var(--a-text-3)" : "#f87171",
                      cursor: deleting === work.id ? "not-allowed" : "pointer",
                      fontSize: 12,
                    }}
                  >
                    {deleting === work.id ? "..." : "刪除"}
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
