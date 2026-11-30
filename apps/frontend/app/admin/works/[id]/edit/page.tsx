"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import ImageUploader from "@/components/admin/ImageUploader";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";
const CATEGORIES = ["rings", "necklaces", "bracelets", "earrings", "custom"];
const PRICE_TYPES = ["fixed", "range", "inquiry"] as const;
const STATUSES = ["draft", "published", "archived"] as const;

function getAdminKey(): string {
  if (typeof document === "undefined") return "";
  const m = document.cookie.match(/(?:^|;\s*)admin_key=([^;]*)/);
  return m ? decodeURIComponent(m[1]) : "";
}

type WorkForm = {
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  descriptionZh: string;
  storyZh: string;
  categoryId: string;
  priceType: (typeof PRICE_TYPES)[number];
  price: string;
  currency: string;
  status: (typeof STATUSES)[number];
  isFeatured: boolean;
  isAvailable: boolean;
  isCustomizable: boolean;
  sortOrder: string;
  coverImage: string;
};

const EMPTY: WorkForm = {
  titleZh: "", titleEn: "", subtitleZh: "", descriptionZh: "", storyZh: "",
  categoryId: "rings", priceType: "inquiry", price: "", currency: "TWD",
  status: "draft", isFeatured: false, isAvailable: true, isCustomizable: false, sortOrder: "0",
  coverImage: "",
};

export default function AdminEditWorkPage() {
  const params = useParams();
  const id = Array.isArray(params.id) ? params.id[0] : (params.id as string);
  const router = useRouter();

  const [form, setForm] = useState<WorkForm>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  function set<K extends keyof WorkForm>(k: K, v: WorkForm[K]) {
    setForm(p => ({ ...p, [k]: v }));
  }

  useEffect(() => {
    if (!id) return;
    fetch(`${API_URL}/api/admin/works/${id}`, {
      headers: { "x-admin-key": getAdminKey() },
    })
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(w => {
        setForm({
          titleZh: w.titleZh ?? "",
          titleEn: w.titleEn ?? "",
          subtitleZh: w.subtitleZh ?? "",
          descriptionZh: w.descriptionZh ?? "",
          storyZh: w.storyZh ?? "",
          categoryId: w.categoryId ?? "rings",
          priceType: w.priceType ?? "inquiry",
          price: w.price != null ? String(w.price) : "",
          currency: w.currency ?? "TWD",
          status: w.status ?? "draft",
          isFeatured: w.isFeatured ?? false,
          isAvailable: w.isAvailable ?? true,
          isCustomizable: w.isCustomizable ?? false,
          sortOrder: String(w.sortOrder ?? 0),
          coverImage: w.coverImage ?? "",
        });
      })
      .catch(() => setError("載入作品失敗"))
      .finally(() => setLoading(false));
  }, [id]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!form.titleZh.trim()) { setError("作品名稱必填"); return; }
    setSaving(true); setError("");
    try {
      const body: Record<string, unknown> = {
        titleZh: form.titleZh.trim(),
        titleEn: form.titleEn.trim() || undefined,
        subtitleZh: form.subtitleZh.trim() || undefined,
        descriptionZh: form.descriptionZh.trim() || undefined,
        storyZh: form.storyZh.trim() || undefined,
        categoryId: form.categoryId,
        priceType: form.priceType,
        currency: form.currency,
        status: form.status,
        isFeatured: form.isFeatured,
        isAvailable: form.isAvailable,
        isCustomizable: form.isCustomizable,
        sortOrder: parseInt(form.sortOrder) || 0,
        coverImage: form.coverImage.trim() || undefined,
      };
      if (form.priceType === "fixed" && form.price) body.price = parseFloat(form.price);
      const res = await fetch(`${API_URL}/api/admin/works/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "x-admin-key": getAdminKey() },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message ?? `HTTP ${res.status}`);
      router.push("/admin/works");
    } catch (err) {
      setError(err instanceof Error ? err.message : "儲存失敗");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!confirm("確認刪除（封存）此作品？")) return;
    setDeleting(true); setError("");
    try {
      const res = await fetch(`${API_URL}/api/admin/works/${id}`, {
        method: "DELETE",
        headers: { "x-admin-key": getAdminKey() },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      router.push("/admin/works");
    } catch {
      setError("刪除失敗");
      setDeleting(false);
    }
  }

  const field: React.CSSProperties = {
    display: "block", width: "100%", padding: "8px 10px",
    background: "var(--a-raised)", border: "1px solid var(--a-line-strong)", borderRadius: 4,
    color: "var(--a-text)", fontSize: 14, boxSizing: "border-box",
  };

  if (loading) return <p style={{ color: "var(--a-text-3)", fontSize: 14 }}>載入中...</p>;

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 28 }}>
        <div>
          <h1 className="admin-page-title">編輯作品</h1>
          <button onClick={() => router.back()} style={{ background: "none", border: "none", color: "var(--a-text-3)", fontSize: 13, cursor: "pointer", padding: 0 }}>
            ← 返回列表
          </button>
        </div>
        <button
          onClick={handleDelete}
          disabled={deleting}
          style={{ padding: "8px 16px", background: "transparent", border: "1px solid #3a1a1a", borderRadius: 4, color: deleting ? "var(--a-text-3)" : "#f87171", fontSize: 13, cursor: deleting ? "not-allowed" : "pointer" }}
        >
          {deleting ? "刪除中..." : "封存作品"}
        </button>
      </div>

      <div style={{ maxWidth: 680, background: "var(--a-surface)", border: "1px solid var(--a-line)", borderRadius: 8, padding: "28px 24px" }}>
        <form onSubmit={handleSave}>
          <div className="admin-form-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 20 }}>
            <div>
              <label className="admin-label">作品名稱（中）*</label>
              <input className="admin-field" value={form.titleZh} onChange={e => set("titleZh", e.target.value)} />
            </div>
            <div>
              <label className="admin-label">作品名稱（英）</label>
              <input className="admin-field" value={form.titleEn} onChange={e => set("titleEn", e.target.value)} />
            </div>
          </div>

          <div className="admin-field-group">
            <label className="admin-label">副標題</label>
            <input className="admin-field" value={form.subtitleZh} onChange={e => set("subtitleZh", e.target.value)} />
          </div>

          <div className="admin-field-group">
            <label className="admin-label">作品描述</label>
            <textarea style={{ ...field, minHeight: 80, resize: "vertical" }} value={form.descriptionZh} onChange={e => set("descriptionZh", e.target.value)} />
          </div>

          <div className="admin-field-group">
            <label className="admin-label">作品故事</label>
            <textarea style={{ ...field, minHeight: 80, resize: "vertical" }} value={form.storyZh} onChange={e => set("storyZh", e.target.value)} />
          </div>

          <div className="admin-field-group">
            <label className="admin-label">封面圖片</label>
            <ImageUploader value={form.coverImage} onChange={v => set("coverImage", v)} />
          </div>

          <div className="admin-form-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16, marginBottom: 20 }}>
            <div>
              <label className="admin-label">分類</label>
              <select className="admin-field" value={form.categoryId} onChange={e => set("categoryId", e.target.value)}>
                {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="admin-label">狀態</label>
              <select className="admin-field" value={form.status} onChange={e => set("status", e.target.value as typeof form.status)}>
                {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className="admin-label">排序</label>
              <input className="admin-field" type="number" value={form.sortOrder} onChange={e => set("sortOrder", e.target.value)} />
            </div>
          </div>

          <div className="admin-form-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16, marginBottom: 20 }}>
            <div>
              <label className="admin-label">價格類型</label>
              <select className="admin-field" value={form.priceType} onChange={e => set("priceType", e.target.value as typeof form.priceType)}>
                {PRICE_TYPES.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            {form.priceType === "fixed" && (
              <div>
                <label className="admin-label">價格（NT$）</label>
                <input className="admin-field" type="number" value={form.price} onChange={e => set("price", e.target.value)} />
              </div>
            )}
            <div>
              <label className="admin-label">幣別</label>
              <input className="admin-field" value={form.currency} onChange={e => set("currency", e.target.value)} />
            </div>
          </div>

          <div style={{ display: "flex", gap: 24, marginBottom: 24, flexWrap: "wrap" }}>
            {(["isFeatured", "isAvailable", "isCustomizable"] as const).map(k => (
              <label key={k} style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input type="checkbox" checked={form[k] as boolean} onChange={e => set(k, e.target.checked)} />
                <span style={{ color: "var(--a-text-2)", fontSize: 14 }}>
                  {k === "isFeatured" ? "精選" : k === "isAvailable" ? "可購買" : "可客製"}
                </span>
              </label>
            ))}
          </div>

          {error && <p style={{ color: "#f87171", fontSize: 13, marginBottom: 16 }}>{error}</p>}

          <button
            type="submit"
            disabled={saving}
            className="admin-btn"
          >
            {saving ? "儲存中..." : "儲存變更"}
          </button>
        </form>
      </div>
    </>
  );
}
