"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import WorkHeroImage from "./WorkHeroImage";
import WorkHeroVideo from "./WorkHeroVideo";

interface GalleryImage {
  url: string;
  altZh?: string;
}

interface Props {
  images: GalleryImage[];
  title: string;
  video?: string | null;
}

export default function WorkGallery({ images, title, video }: Props) {
  const [selected, setSelected] = useState(images[0]?.url);
  const [failed, setFailed] = useState<string[]>([]);
  const [watching, setWatching] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [full, setFull] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const photos = images.filter(image => !failed.includes(image.url));
  const count = photos.length;
  const index = Math.max(0, photos.findIndex(image => image.url === selected));
  const current = photos[index];
  const hasPhotos = count > 0;
  const onVideoFail = useCallback(() => { setWatching(false); setVideoFailed(true); }, []);

  function select(i: number, focusThumb = false) {
    const next = (i + count) % count;
    setWatching(false);
    setSelected(photos[next].url);
    if (focusThumb) strip.current?.querySelectorAll<HTMLButtonElement>("button[data-photo-thumb]")[next]?.focus({ preventScroll: true });
  }

  useEffect(() => {
    const row = strip.current;
    const thumb = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row || !thumb) return;
    const offset = thumb.offsetLeft - row.scrollLeft;
    if (offset < 0 || offset + thumb.offsetWidth > row.clientWidth) {
      row.scrollLeft = thumb.offsetLeft - (row.clientWidth - thumb.offsetWidth) / 2;
    }
  }, [current, watching]);

  useEffect(() => {
    const element = dialog.current;
    if (!full || !element || !hasPhotos) return;
    const previous = document.documentElement.style.overflow;
    const host = stage.current;
    document.documentElement.style.overflow = "hidden";
    element.showModal();
    return () => {
      element.close();
      document.documentElement.style.overflow = previous;
      host?.querySelector("button")?.focus({ preventScroll: true });
    };
  }, [full, hasPhotos]);

  if (!current) return <p className="work-photo-unavailable" role="status">作品照片暫時無法顯示</p>;

  const markFailed = (url: string) => setFailed(prev => prev.includes(url) ? prev : [...prev, url]);
  const photo = (enlarged: boolean) => (
    <WorkHeroImage src={current.url} alt={current.altZh ?? title}
      label={`放大檢視第 ${index + 1} 張：${current.altZh ?? title}`} full={enlarged}
      onOpen={() => setFull(true)} onStep={dir => select(index + dir)} onFail={() => markFailed(current.url)} />
  );
  const counter = <span className="work-counter" aria-live="polite" aria-atomic="true">
    {watching ? "影片" : `${index + 1} / ${count}`}
  </span>;

  return (
    <div className="work-media" role="group" aria-label={title + "作品圖廊"}
      onKeyDown={e => {
        if (watching || count < 2 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          const thumb = (e.target as HTMLElement).closest("button[data-photo-thumb]");
          select(index + (e.key === "ArrowLeft" ? -1 : 1), !!thumb);
        }
      }}>
      <div className="work-stage" ref={stage}>
        {watching && video ? (
          <WorkHeroVideo src={video} poster={current.url} alt={title + "作品影片"} onFail={onVideoFail} />
        ) : photo(false)}
      </div>
      {(count > 1 || video) && (
        <div className="work-filmstrip">
          <div className="work-thumbs" ref={strip}>
            {photos.map((image, i) => (
              <button key={image.url} type="button" data-photo-thumb aria-label={`查看第 ${i + 1} 張：${image.altZh ?? title}`}
                aria-pressed={!watching && index === i} onClick={() => select(i)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={image.url} alt="" loading="lazy" onError={() => markFailed(image.url)}
                  ref={node => { if (node?.complete && !node.naturalWidth) markFailed(image.url); }} />
              </button>
            ))}
            {video && !videoFailed && (
              <button type="button" className="work-play" aria-pressed={watching}
                onClick={() => setWatching(true)}>播放影片</button>
            )}
          </div>
          {counter}
        </div>
      )}
      {videoFailed && <p className="work-video-note" role="status">影片暫時無法播放，已顯示照片。</p>}
      <dialog ref={dialog} aria-label={title + "全螢幕檢視"} data-lenis-prevent
        onClose={() => setFull(false)} className="work-viewer">
        {full && <>
          <div className="work-viewer-bar">
            <span>{title}</span>
            <button type="button" aria-label="關閉" onClick={() => setFull(false)}>關閉 ×</button>
          </div>
          <div className="work-stage">{photo(true)}</div>
          <div className="work-viewer-bar">
            {count > 1 && <button type="button" aria-label="上一張" onClick={() => select(index - 1)}>← 上一張</button>}
            {counter}
            {count > 1 && <button type="button" aria-label="下一張" onClick={() => select(index + 1)}>下一張 →</button>}
          </div>
        </>}
      </dialog>
    </div>
  );
}
