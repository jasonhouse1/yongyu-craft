import { workImagesFor, type WorkMedia } from "@/lib/standInImages";

export default function WorkThumbnail({ work }: { work: WorkMedia }) {
  const image = workImagesFor(work)[0];
  if (image) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="works-card-img" src={image.url} alt={image.altZh} />;
  }
  return (
    <div className="works-card-fallback">
      <span aria-hidden="true">{work.titleZh[0]}</span>
      <small>尚無作品照片</small>
    </div>
  );
}
