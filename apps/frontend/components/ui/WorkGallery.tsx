"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface GalleryImage {
  id?: string;
  url: string;
  altZh?: string;
}

interface Props {
  images: GalleryImage[];
  title: string;
  /** Section eyebrow label, e.g. 「多視角」 */
  eyebrow?: string;
}

/**
 * 作品多視角圖廊 + 放大檢視（lightbox）。
 * - 無圖時不渲染任何東西（資產就緒型：老闆補上多角度照片後自動顯示）。
 * - 縮圖點擊開啟全螢幕 lightbox：點圖切換 1x/2.5x 放大、拖曳平移、鍵盤 ← → Esc、縮圖/計數導覽。
 */
export default function WorkGallery({ images, title, eyebrow = "多視角" }: Props) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  const count = images.length;

  const close = useCallback(() => {
    setOpen(false);
    setZoomed(false);
    setPan({ x: 0, y: 0 });
  }, []);

  const go = useCallback(
    (dir: number) => {
      setZoomed(false);
      setPan({ x: 0, y: 0 });
      setIndex((i) => (i + dir + count) % count);
    },
    [count],
  );

  const openAt = (i: number) => {
    setIndex(i);
    setZoomed(false);
    setPan({ x: 0, y: 0 });
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight" && count > 1) go(1);
      else if (e.key === "ArrowLeft" && count > 1) go(-1);
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, count, go, close]);

  if (count === 0) return null;

  const current = images[index];

  return (
    <section style={{ backgroundColor: "#080706", padding: "6rem 3rem" }}>
      <div style={{ maxWidth: "1100px", margin: "0 auto" }}>
        <p style={{ fontSize: "0.65rem", letterSpacing: "0.5em", color: "#C49A5A", textTransform: "uppercase", marginBottom: "2.5rem" }}>
          {eyebrow}
        </p>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
            gap: "1rem",
          }}
        >
          {images.map((img, i) => (
            <button
              key={img.id ?? img.url ?? i}
              type="button"
              onClick={() => openAt(i)}
              aria-label={`放大檢視第 ${i + 1} 張：${img.altZh ?? title}`}
              style={{
                position: "relative",
                aspectRatio: "1 / 1",
                overflow: "hidden",
                border: "1px solid rgba(196,154,90,0.12)",
                background: "#0D0C0B",
                cursor: "zoom-in",
                padding: 0,
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={img.url}
                alt={img.altZh ?? title}
                loading="lazy"
                style={{ width: "100%", height: "100%", objectFit: "cover", display: "block", transition: "transform 0.6s ease" }}
                onMouseEnter={(e) => (e.currentTarget.style.transform = "scale(1.05)")}
                onMouseLeave={(e) => (e.currentTarget.style.transform = "scale(1)")}
              />
            </button>
          ))}
        </div>
      </div>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${title} 放大檢視`}
          onClick={close}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 100,
            background: "rgba(5,4,4,0.94)",
            backdropFilter: "blur(6px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {/* Close */}
          <button
            type="button"
            onClick={close}
            aria-label="關閉"
            style={{ position: "absolute", top: "1.5rem", right: "2rem", background: "none", border: "none", color: "#C49A5A", fontSize: "1.75rem", cursor: "pointer", lineHeight: 1, zIndex: 2 }}
          >
            ✕
          </button>

          {count > 1 && (
            <>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); go(-1); }}
                aria-label="上一張"
                style={navBtn("left")}
              >
                ‹
              </button>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); go(1); }}
                aria-label="下一張"
                style={navBtn("right")}
              >
                ›
              </button>
            </>
          )}

          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={current.url}
            alt={current.altZh ?? title}
            onClick={(e) => {
              e.stopPropagation();
              setZoomed((z) => !z);
              setPan({ x: 0, y: 0 });
            }}
            onMouseDown={(e) => {
              if (!zoomed) return;
              e.preventDefault();
              dragRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
            }}
            onMouseMove={(e) => {
              if (!zoomed || !dragRef.current) return;
              setPan({ x: dragRef.current.px + (e.clientX - dragRef.current.x), y: dragRef.current.py + (e.clientY - dragRef.current.y) });
            }}
            onMouseUp={() => { dragRef.current = null; }}
            onMouseLeave={() => { dragRef.current = null; }}
            style={{
              maxWidth: "90vw",
              maxHeight: "86vh",
              objectFit: "contain",
              userSelect: "none",
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoomed ? 2.5 : 1})`,
              transition: dragRef.current ? "none" : "transform 0.35s ease",
              cursor: zoomed ? "grab" : "zoom-in",
              touchAction: "pinch-zoom",
            }}
            draggable={false}
          />

          {/* Counter */}
          <div style={{ position: "absolute", bottom: "1.75rem", left: 0, right: 0, textAlign: "center", color: "rgba(232,236,240,0.65)", fontSize: "0.75rem", letterSpacing: "0.2em" }}>
            {index + 1} / {count}
          </div>
        </div>
      )}
    </section>
  );
}

function navBtn(side: "left" | "right"): React.CSSProperties {
  return {
    position: "absolute",
    [side]: "1.5rem",
    top: "50%",
    transform: "translateY(-50%)",
    background: "rgba(13,12,11,0.6)",
    border: "1px solid rgba(196,154,90,0.25)",
    color: "#C49A5A",
    width: "48px",
    height: "48px",
    borderRadius: "50%",
    fontSize: "1.75rem",
    cursor: "pointer",
    lineHeight: 1,
    zIndex: 2,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  };
}
