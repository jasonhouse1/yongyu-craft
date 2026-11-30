"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

function getAdminKey(): string {
  if (typeof document === "undefined") return "";
  const m = document.cookie.match(/(?:^|;\s*)admin_key=([^;]*)/);
  return m ? decodeURIComponent(m[1]) : "";
}

type Row = Record<string, unknown>;
function toArray(d: unknown): Row[] {
  if (Array.isArray(d)) return d as Row[];
  if (d && typeof d === "object" && Array.isArray((d as { items?: unknown }).items)) return (d as { items: Row[] }).items;
  return [];
}

type Overview = {
  worksTotal: number | null; worksPublished: number | null;
  inquiriesPending: number | null; inquiriesTotal: number | null;
  campaignsActive: number | null;
  recent: { id: string; name?: string; email?: string; status?: string; createdAt?: string }[];
};

const PENDING_STATUSES = new Set(["newInquiry", "pending", "new"]);

export default function AdminPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");

  useEffect(() => {
    const h = { "x-admin-key": getAdminKey() };
    const get = async (path: string): Promise<unknown | null> => {
      try { const r = await fetch(`${API_URL}${path}`, { headers: h }); return r.ok ? await r.json() : null; }
      catch { return null; }
    };
    (async () => {
      // 每個 endpoint 獨立：單一失敗不影響其他；失敗者保留 null（顯示「—」，不冒充 0）。
      const [w, iq, cp] = await Promise.all([
        get("/api/admin/works?limit=100"),
        get("/api/admin/inquiries?limit=100"),
        get("/api/admin/campaigns"),
      ]);
      if (w === null && iq === null && cp === null) { setState("error"); return; }
      const works = w ? toArray(w) : [];
      const inquiries = iq ? toArray(iq) : [];
      const total = (d: unknown, arr: Row[]) => (typeof (d as Row)?.total === "number" ? ((d as Row).total as number) : arr.length);
      setData({
        worksTotal: w ? total(w, works) : null,
        worksPublished: w ? works.filter((x) => x.status === "published").length : null,
        inquiriesTotal: iq ? total(iq, inquiries) : null,
        inquiriesPending: iq ? inquiries.filter((x) => PENDING_STATUSES.has(String(x.status))).length : null,
        campaignsActive: cp ? toArray(cp).filter((x) => Boolean(x.isActive)).length : null,
        recent: iq ? inquiries.slice(0, 5).map((x) => ({ id: String(x.id), name: (x.name ?? x.customerName) as string | undefined, email: x.email as string | undefined, status: x.status as string | undefined, createdAt: x.createdAt as string | undefined })) : [],
      });
      setState("ok");
    })();
  }, []);

  const n = (v: number | null | undefined) => (typeof v === "number" ? v : "—");

  const cards = [
    { href: "/admin/works", label: "作品", Icon: IconGem, main: data?.worksTotal, sub: data?.worksPublished != null ? `已發布 ${data.worksPublished} 件` : "作品總數", cta: "管理作品" },
    { href: "/admin/inquiries", label: "待處理詢價", Icon: IconMail, main: data?.inquiriesPending, sub: data?.inquiriesTotal != null ? `詢價共 ${data.inquiriesTotal} 筆` : "待回覆", cta: "處理詢價" },
    { href: "/admin/campaigns", label: "進行中活動", Icon: IconTag, main: data?.campaignsActive, sub: "行銷橫幅", cta: "管理活動" },
  ];

  return (
    <>
      <h1 className="admin-page-title">控制台</h1>
      <p className="admin-subtitle">永裕工藝後台 · 營運總覽</p>

      {state === "error" && (
        <div className="admin-card" style={{ padding: "14px 18px", marginBottom: 20, color: "var(--a-text-2)", fontSize: 14 }}>
          無法連線後端，暫時無法載入統計。<span className="admin-error" style={{ marginLeft: 8 }}>（確認後端服務運行中）</span>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 18, marginBottom: 26 }}>
        {cards.map((c) => (
          <Link key={c.href} href={c.href} className="admin-stat-card">
            <div className="admin-stat-top">
              <c.Icon />
              <span className="admin-stat-label">{c.label}</span>
            </div>
            <div className="admin-stat-value admin-num">{n(c.main)}</div>
            <div className="admin-stat-sub">{c.sub}</div>
            <div className="admin-stat-cta">{c.cta} →</div>
          </Link>
        ))}
      </div>

      <section>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 12 }}>
          <h2 className="admin-section-title">最近詢價</h2>
          <Link href="/admin/inquiries" className="admin-link-more">查看全部 →</Link>
        </div>
        <div className="admin-card" style={{ overflow: "hidden" }}>
          {state === "loading" && <div className="admin-loading" style={{ padding: "1.5rem" }}>載入中…</div>}
          {state === "error" && <div className="admin-empty">暫無法載入詢價</div>}
          {state === "ok" && (data?.recent.length ? (
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {data.recent.map((r) => (
                <li key={r.id} className="admin-row">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ color: "var(--a-text)", fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.name || "（未具名）"}</div>
                    <div style={{ color: "var(--a-text-3)", fontSize: 13 }}>{r.email || ""}</div>
                  </div>
                  {r.status && <InquiryBadge status={r.status} />}
                </li>
              ))}
            </ul>
          ) : (
            <div className="admin-empty">目前沒有詢價</div>
          ))}
        </div>
      </section>
    </>
  );
}

function InquiryBadge({ status }: { status: string }) {
  const map: Record<string, { cls: string; label: string }> = {
    newInquiry: { cls: "is-draft", label: "新詢價" },
    pending: { cls: "is-draft", label: "待處理" },
    replied: { cls: "is-published", label: "已回覆" },
    contacted: { cls: "is-published", label: "已聯繫" },
    negotiating: { cls: "is-draft", label: "洽談中" },
    completed: { cls: "is-archived", label: "已成交" },
  };
  const m = map[status] ?? { cls: "is-archived", label: status };
  return <span className={`admin-badge ${m.cls}`}>{m.label}</span>;
}

const IconGem = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"><path d="M12 3 20 9 12 21 4 9Z" /><path d="M4 9H20" /></svg>
);
const IconMail = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3.5 7 12 13 20.5 7" /></svg>
);
const IconTag = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"><path d="M3 11 11 3h10v10l-8 8z" /><circle cx="16.5" cy="7.5" r="1.4" /></svg>
);
