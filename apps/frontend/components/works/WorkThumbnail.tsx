"use client";

import { useState } from "react";
import { workImagesFor, type WorkMedia } from "@/lib/standInImages";

type ThumbnailWork = WorkMedia & { id: string };

export default function WorkThumbnail({ work }: { work: ThumbnailWork }) {
  const images = workImagesFor(work);
  return <Thumbnail key={JSON.stringify([work.id, images])} images={images} title={work.titleZh} />;
}

function Thumbnail({ images, title }: { images: ReturnType<typeof workImagesFor>; title: string }) {
  const [index, setIndex] = useState(0);
  const image = images[index];
  if (image) {
    const fail = () => setIndex(current => current === index ? current + 1 : current);
    // eslint-disable-next-line @next/next/no-img-element
    return <img key={image.url} className="works-card-img" src={image.url} alt={image.altZh}
      onError={fail} ref={node => { if (node?.complete && !node.naturalWidth) fail(); }} />;
  }
  return (
    <div className="works-card-fallback">
      <span aria-hidden="true">{title[0]}</span>
      <small>尚無作品照片</small>
    </div>
  );
}
