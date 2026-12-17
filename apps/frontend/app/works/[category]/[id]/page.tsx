import { cache } from "react";
import { getWork } from "@/lib/api";
import { categoryLabel } from "@/lib/categories";
import { buildWorkMetadata } from "@/lib/workMetadata";
import messages from "@/messages/zh.json";
import Link from "next/link";
import { notFound } from "next/navigation";
import InnerNav from "@/components/ui/InnerNav";
import FavoriteButton from "@/components/ui/FavoriteButton";
import WorkGallery from "@/components/ui/WorkGallery";
import { heroVideoFor } from "@/lib/heroVideos";
import { workImagesFor } from "@/lib/standInImages";
import { workOffer } from "@/lib/workOffer";
import "./work-detail.css";
import "./gallery.css";
import type { Metadata } from "next";

const unavailableTitle = "作品暫時無法載入";
const loadWorkDetail = cache(async (id: string) => {
  try {
    return { work: await getWork(id) };
  } catch {
    return { error: true };
  }
});

// 每件作品獨立的 SEO／分享預覽：標題、描述、canonical 與 OG/Twitter 卡片。
// 沒有這個時，每個作品頁都沿用全站通用的標題與預覽圖，分享到 LINE/IG 看不出是哪一件。
export async function generateMetadata({
  params,
}: {
  params: Promise<{ category: string; id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  // canonical 與分享圖規則集中在 buildWorkMetadata（純函式、可隔離測試）：
  // 一律以查到的 work.categoryId/work.id 生成 canonical，不信任請求端 params。
  const result = await loadWorkDetail(id);
  return result.error ? { title: unavailableTitle, robots: { index: false } } : buildWorkMetadata(result.work ?? null);
}

export default async function WorkDetailPage({
  params,
}: {
  params: Promise<{ category: string; id: string }>;
}) {
  const { id } = await params;
  const t = messages;

  const result = await loadWorkDetail(id);
  if (result.error) {
    return (
      <main className="work-detail">
        <InnerNav />
        <div className="work-intro">
          <h1>{unavailableTitle}</h1>
          <form method="get"><button className="btn-cta-outline" type="submit">重新載入</button></form>
          <Link className="btn-cta-outline" href="/inquiry">前往一般詢價</Link>
        </div>
      </main>
    );
  }
  const work = result.work;
  if (!work) notFound();

  const images = workImagesFor(work);
  const cover = images[0]?.url;
  const heroVideo = work.videoUrl?.trim() || heroVideoFor(cover);
  const offer = workOffer(work);
  const inquiryHref = `/inquiry?workId=${encodeURIComponent(work.id)}`;
  const specs = [
    [t.works.materials, work.materials.filter(Boolean).join("、")],
    [t.works.techniques, work.techniques.filter(Boolean).join("、")],
    [t.works.dimensions, work.dimensions],
    ["重量", work.weight],
    [t.works.year, work.year],
  ].filter(([, value]) => value?.trim());

  return (
    <main className="work-detail">
      <InnerNav>
        <FavoriteButton workId={work.id} categoryId={work.categoryId} />
      </InnerNav>

      <header className="work-intro">
        {cover && <WorkGallery key={work.id} images={images} title={work.titleZh} video={heroVideo} />}
        <div className="work-summary">
          <Link className="work-category" href={`/works?category=${encodeURIComponent(work.categoryId)}`}>
            ← {categoryLabel(work.categoryId)}
          </Link>
          <h1>{work.titleZh}</h1>
          {work.subtitleZh && <p>{work.subtitleZh}</p>}
          {!cover && <p>尚無作品照片</p>}
          <p className="work-offer">{offer.summary}</p>
          <Link href={inquiryHref} className="btn-cta-outline">{offer.action}</Link>

          {specs.length > 0 && (
            <dl className="work-specs">
              {specs.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </header>

      {(work.descriptionZh || work.storyZh) && (
        <section className="work-story">
          <h2>作品故事</h2>
          {work.descriptionZh && <p>{work.descriptionZh}</p>}
          {work.storyZh && <p>{work.storyZh}</p>}
        </section>
      )}

      <div className="work-links">
        {(cover || work.descriptionZh || work.storyZh) && (
          <Link href={inquiryHref} className="btn-cta-outline">{offer.action}</Link>
        )}
        <Link href="/works">← {t.works.backToWorks}</Link>
      </div>
    </main>
  );
}
