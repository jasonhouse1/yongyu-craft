"use client";

import { useEffect, useRef } from "react";

interface Props {
  src: string;
  poster: string;
  alt: string;
  onFail: () => void;
}

export default function WorkHeroVideo({ src, poster, alt, onFail }: Props) {
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    // 由客人主動選擇影片。檔案逾時、拒絕播放或格式不支援都回到照片。
    const timer = window.setTimeout(() => {
      if (element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) onFail();
    }, 10000);
    let active = true;
    element.play().catch(() => { if (active) onFail(); });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [src, onFail]);

  return <video ref={video} src={src} poster={poster} aria-label={alt} controls muted playsInline onError={onFail} />;
}
