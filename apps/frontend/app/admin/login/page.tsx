"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function AdminLoginPage() {
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!key.trim()) {
      setError("請輸入 Admin Key");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";
      const res = await fetch(`${apiUrl}/api/admin/works?limit=1`, {
        headers: { "x-admin-key": key.trim() },
      });
      if (res.status === 401 || res.status === 403) {
        setError("登入驗證未通過。");
        return;
      }
      if (res.status === 429) {
        setError("嘗試次數過多，請稍後再試。");
        return;
      }
      if (!res.ok) throw new Error("Admin verification unavailable");
      const result = await res.json();
      if (result?.page !== 1 || result.limit !== 1 || !Number.isSafeInteger(result.total) || result.total < 0
        || !Array.isArray(result.items) || result.items.length !== Math.min(1, result.total)
        || !result.items.every((item: { id?: unknown } | null) => typeof item?.id === "string" && item.id.trim())) {
        throw new Error("Invalid admin verification response");
      }
      document.cookie = `admin_key=${encodeURIComponent(key.trim())}; path=/; max-age=86400; samesite=strict`;
      router.push("/admin");
      router.refresh();
    } catch {
      setError("連線失敗，請稍後再試");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      style={{
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        minHeight: "calc(100vh - 52px)",
      }}
    >
      <div
        style={{
          width: 360,
          background: "#111",
          border: "1px solid #1f1f1f",
          borderRadius: 8,
          padding: "32px 28px",
        }}
      >
        <h1
          style={{
            color: "#e5e5e5",
            fontSize: 18,
            fontWeight: 500,
            marginBottom: 24,
          }}
        >
          後台登入
        </h1>
        <form onSubmit={handleSubmit}>
          <label
            htmlFor="admin-key"
            style={{
              display: "block",
              color: "#888",
              fontSize: 12,
              marginBottom: 8,
              letterSpacing: "0.04em",
            }}
          >
            ADMIN KEY
          </label>
          <input
            id="admin-key"
            type="password"
            value={key}
            onChange={(e) => {
              setKey(e.target.value);
              setError("");
            }}
            style={{
              width: "100%",
              padding: "10px 12px",
              background: "#1a1a1a",
              border: "1px solid #2a2a2a",
              borderRadius: 4,
              color: "#e5e5e5",
              fontSize: 14,
              boxSizing: "border-box",
              outline: "none",
            }}
            autoFocus
          />
          {error && (
            <p style={{ color: "#f87171", fontSize: 12, marginTop: 8 }}>
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={loading}
            style={{
              width: "100%",
              marginTop: 16,
              padding: "10px",
              background: loading ? "#5a4a38" : "#8c7355",
              border: "none",
              borderRadius: 4,
              color: "#fff",
              fontSize: 14,
              cursor: loading ? "not-allowed" : "pointer",
            }}
          >
            {loading ? "登入中..." : "登入"}
          </button>
        </form>
      </div>
    </div>
  );
}
