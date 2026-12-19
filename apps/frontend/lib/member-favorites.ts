"use client";

import { useEffect, useState } from "react";
import type { WorkSnapshot } from "./api";
import { hasMediaGate, withoutMedia } from "./media-protocol";

const endpoint = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000") + "/api/member/favorites";

type Favorite = Pick<WorkSnapshot, "id" | "titleZh" | "categoryId" | "coverImage"> & Partial<Pick<WorkSnapshot, "images">>;
type Favorites = { kind: "loading" | "expired" | "error" } | { kind: "ready"; items: Favorite[] };
const loading: Favorites = { kind: "loading" };
const expired: Favorites = { kind: "expired" };

export function favoriteError(status?: number) {
  if (status === 401 || status === 403) return "登入已失效，請重新登入。";
  if (status === 429) return "操作過於頻繁，請稍後再試。";
  return "暫時無法確認收藏狀態，請稍後再試。";
}

export function useFavorites(token: string | null) {
  const [result, setResult] = useState<{ token: string; revision: number; state: Favorites }>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    function save(state: Favorites) {
      if (token && !controller.signal.aborted) setResult({ token, revision, state });
    }
    async function read() {
      try {
        const res = await fetch(endpoint, {
          headers: { Authorization: "Bearer " + token }, signal: controller.signal, cache: "no-store",
        });
        if (res.status === 401 || res.status === 403) return save(expired);
        if (!res.ok) return save({ kind: "error" });
        const data = await res.json();
        if (!Array.isArray(data?.items) || !data.items.every((item: Favorite | null) =>
          typeof item?.id === "string" && typeof item.titleZh === "string"
          && typeof item.categoryId === "string" && typeof item.coverImage === "string"
          && (item.images === undefined || Array.isArray(item.images)))) return save({ kind: "error" });
        save({ kind: "ready", items: hasMediaGate(res) ? data.items : data.items.map(withoutMedia) });
      } catch {
        save({ kind: "error" });
      }
    }
    void read();
    return () => controller.abort();
  }, [token, revision]);
  const state = !token ? expired : result?.token === token && result.revision === revision ? result.state : loading;
  return { state, reload: () => setRevision(value => value + 1) };
}

export async function changeFavorite(token: string, id: string, method: "POST" | "DELETE") {
  try {
    const res = await fetch(endpoint + "/" + encodeURIComponent(id), {
      method, headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(15000),
    });
    return res.ok ? undefined : favoriteError(res.status);
  } catch {
    return favoriteError();
  }
}
