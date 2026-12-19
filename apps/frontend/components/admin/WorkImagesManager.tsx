"use client";

import { previewPath } from "@/lib/media-path";
import { useRef, useState } from "react";

export interface WorkImg {
  id: string;
  url: string;
  altZh?: string;
  sortOrder: number;
}

interface Props {
  images: WorkImg[];
  coverImage: string;
  onImagesChange: (images: WorkImg[]) => void;
  onCoverChange: (url: string) => void;
}

/**
 * 後台作品「多視角圖片 + 選封面」管理器。
 * - 上傳多張（走 /api/upload）。
 * - 每張可「設為封面」（設定 coverImage）或移除、左右排序。
 * - 第一張上傳的圖若尚無封面會自動設為封面。
 */
export default function WorkImagesManager({ images, coverImage, onImagesChange, onCoverChange }: Props) {
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const genId = () =>
    (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

  async function handleFiles(files: FileList) {
    setErr("");
    setUploading(true);
    try {
      const added: WorkImg[] = [];
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append("file", file);
        // x-media-upload 標頭配合 SEC-001（#33）安全上傳的來源驗證；相容舊 route（會被忽略）
        const res = await fetch("/api/upload", { method: "POST", headers: { "x-media-upload": "1" }, body: fd });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.url) throw new Error(data.error ?? "上傳失敗");
        added.push({ id: genId(), url: data.url, sortOrder: images.length + added.length });
      }
      const next = [...images, ...added];
      onImagesChange(next);
      if (!coverImage && added[0]) onCoverChange(added[0].url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "上傳失敗");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function remove(id: string) {
    const target = images.find((im) => im.id === id);
    const next = images.filter((im) => im.id !== id).map((im, i) => ({ ...im, sortOrder: i }));
    onImagesChange(next);
    if (target && target.url === coverImage) onCoverChange(next[0]?.url ?? "");
  }

  function move(id: string, dir: -1 | 1) {
    const i = images.findIndex((im) => im.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= images.length) return;
    const next = [...images];
    [next[i], next[j]] = [next[j], next[i]];
    onImagesChange(next.map((im, k) => ({ ...im, sortOrder: k })));
  }

  const addUrl = () => {
    const url = window.prompt("貼上圖片 URL：")?.trim();
    if (!url) return;
    const next = [...images, { id: genId(), url, sortOrder: images.length }];
    onImagesChange(next);
    if (!coverImage) onCoverChange(url);
  };

  const thumb = (im: WorkImg) => {
    const preview = previewPath(im.url);
    const isCover = im.url === coverImage;
    return (
      <div key={im.id} style={{ position: "relative", border: `2px solid ${isCover ? "#c4a87a" : "#2a2a2a"}`, borderRadius: 6, overflow: "hidden", background: "#0d0d0d" }}>
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt={im.altZh ?? ""} style={{ width: "100%", height: 110, objectFit: "cover", display: "block" }} />
        ) : <span>非站內上傳，無法預覽</span>}
        {isCover && (
          <span style={{ position: "absolute", top: 4, left: 4, background: "#c4a87a", color: "#0a0a0a", fontSize: 10, padding: "2px 6px", borderRadius: 3, letterSpacing: "0.05em" }}>封面</span>
        )}
        <div style={{ display: "flex", gap: 2, padding: 4, background: "#141414" }}>
          {!isCover && (
            <button type="button" onClick={() => onCoverChange(im.url)} style={btn} title="設為封面">設封面</button>
          )}
          <button type="button" onClick={() => move(im.id, -1)} style={btn} title="左移">←</button>
          <button type="button" onClick={() => move(im.id, 1)} style={btn} title="右移">→</button>
          <button type="button" onClick={() => remove(im.id)} style={{ ...btn, color: "#f87171", marginLeft: "auto" }} title="移除">✕</button>
        </div>
      </div>
    );
  };

  return (
    <div>
      <p style={{ color: "#A8A39D", fontSize: 12, marginBottom: 8 }}>
        圖片須經核准且作品已發布才會公開。請勿上傳客戶照片、私密設計稿或證書。
      </p>
      {images.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))", gap: 10, marginBottom: 12 }}>
          {images.map(thumb)}
        </div>
      )}
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button type="button" onClick={() => inputRef.current?.click()} disabled={uploading} style={{ ...uploadBtn, opacity: uploading ? 0.6 : 1 }}>
          {uploading ? "上傳中…" : "＋ 上傳圖片（可多選）"}
        </button>
        <button type="button" onClick={addUrl} style={{ ...btn, padding: "8px 12px" }}>貼上 URL</button>
        <input ref={inputRef} type="file" accept="image/*" multiple hidden onChange={(e) => { if (e.target.files?.length) handleFiles(e.target.files); }} />
      </div>
      <p style={{ color: "#777", fontSize: 11, marginTop: 8 }}>第一張自動設為封面；點各圖「設封面」可改。僅核准的站內素材會顯示於作品卡與圖廊。</p>
      {err && <p style={{ color: "#f87171", fontSize: 12, marginTop: 6 }}>{err}</p>}
    </div>
  );
}

const btn: React.CSSProperties = { background: "#222", border: "1px solid #333", color: "#bbb", fontSize: 11, padding: "4px 7px", borderRadius: 3, cursor: "pointer" };
const uploadBtn: React.CSSProperties = { background: "#8c7355", border: "none", color: "#fff", fontSize: 13, padding: "8px 16px", borderRadius: 4, cursor: "pointer" };
