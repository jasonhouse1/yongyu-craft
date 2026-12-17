"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";

interface Props {
  src: string;
  alt: string;
  label: string;
  full?: boolean;
  onOpen?: () => void;
  onStep: (step: number) => void;
  onFail: () => void;
}

const magnification = 2.5;
const keyboardPan = new Map([
  ["ArrowLeft", { x: 32, y: 0 }], ["ArrowRight", { x: -32, y: 0 }],
  ["ArrowUp", { x: 0, y: 32 }], ["ArrowDown", { x: 0, y: -32 }],
]);
const center = { x: 0, y: 0 };
const clamp = (offset: number, limit: number) => Math.max(-limit, Math.min(offset, limit));

export default function WorkHeroImage({ src, alt, label, full, onOpen, onStep, onFail }: Props) {
  const photo = useRef<HTMLImageElement>(null);
  const start = useRef<{ id: number; x: number; y: number; pan: typeof center } | null>(null);
  const suppressClick = useRef(false);
  const [zoom, setZoom] = useState(false);
  const [pan, setPan] = useState(center);
  const [moving, setMoving] = useState(false);

  // 保留同一個按鈕接收 touchend 與鍵盤焦點，切換照片只重置檢視位置。
  useLayoutEffect(() => {
    setZoom(false);
    setPan(center);
    setMoving(false);
    start.current = null;
  }, [src]);

  useEffect(() => {
    // SSR 圖片可能在 React 接管前已回傳 404，這時不會再觸發 onError。
    const image = photo.current;
    if (image?.complete && image.naturalWidth === 0) onFail();
  }, [src, onFail]);

  function panTo(x: number, y: number) {
    const img = photo.current;
    if (!img?.naturalWidth || !img.naturalHeight) return;
    const fit = Math.min(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight);
    const limitX = Math.max(0, (img.naturalWidth * fit * magnification - img.clientWidth) / 2);
    const limitY = Math.max(0, (img.naturalHeight * fit * magnification - img.clientHeight) / 2);
    setPan({
      x: clamp(x, limitX),
      y: clamp(y, limitY),
    });
  }

  function pointAt(element: HTMLElement, x: number, y: number) {
    const rect = element.getBoundingClientRect();
    panTo((rect.left + rect.width / 2 - x) * (magnification - 1),
      (rect.top + rect.height / 2 - y) * (magnification - 1));
  }

  function activate(button: HTMLButtonElement, x: number, y: number, keyboard = false) {
    if (!full) {
      button.focus({ preventScroll: true });
      setZoom(false);
      setPan(center);
      onOpen?.();
      return;
    }
    if (!zoom && !keyboard) pointAt(button, x, y);
    else setPan(center);
    setZoom(!zoom);
  }

  function move(e: PointerEvent<HTMLButtonElement>) {
    if (!full && e.pointerType === "mouse" && !start.current) {
      setZoom(true);
      pointAt(e.currentTarget, e.clientX, e.clientY);
      return;
    }
    const drag = start.current;
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 8) suppressClick.current = true;
    if (full && zoom) {
      setMoving(true);
      panTo(drag.pan.x + dx, drag.pan.y + dy);
    }
  }

  return (
    <button type="button" className="work-photo" aria-label={full ? (zoom ? "縮回原圖" : "放大照片") : label}
      style={{ touchAction: full && zoom ? "none" : "pan-y pinch-zoom", cursor: full && zoom ? "zoom-out" : "zoom-in" }}
      onKeyDown={e => {
        if (!full || !zoom || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        const offset = keyboardPan.get(e.key);
        if (!offset) return;
        e.preventDefault();
        e.stopPropagation();
        panTo(pan.x + offset.x, pan.y + offset.y);
      }}
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return;
        suppressClick.current = false;
        start.current = { id: e.pointerId, x: e.clientX, y: e.clientY, pan };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={e => {
        const drag = start.current;
        if (!drag || drag.id !== e.pointerId) return;
        start.current = null;
        setMoving(false);
        const dx = e.clientX - drag.x;
        if (!(full && zoom) && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(e.clientY - drag.y) * 1.4) {
          suppressClick.current = true;
          onStep(dx < 0 ? 1 : -1);
        }
      }}
      onPointerCancel={() => { start.current = null; setMoving(false); }}
      onPointerLeave={() => { if (!full) { setZoom(false); setPan(center); } }}
      onClick={e => {
        if (e.detail && suppressClick.current) return;
        activate(e.currentTarget, e.clientX, e.clientY, !e.detail);
      }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={photo} src={src} alt={alt} draggable={false} fetchPriority="high" onError={onFail}
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom ? magnification : 1})`,
          transition: moving || (zoom && !full) ? "none" : undefined,
        }} />
      {!full && <span aria-hidden="true" className="work-expand">
        <svg width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4">
          <path d="M2 8V2h6m4 0h6v6m0 4v6h-6m-4 0H2v-6" />
        </svg>
        全螢幕
      </span>}
    </button>
  );
}
