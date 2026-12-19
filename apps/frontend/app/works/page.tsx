import { loadCatalogue } from "@/lib/catalogue";
import { categoryLabel } from "@/lib/categories";
import messages from "@/messages/zh.json";
import Link from "next/link";
import InnerNav from "@/components/ui/InnerNav";
import WorksGallery from "@/components/works/WorksGallery";
import type { Metadata } from "next";

// 作品列表頁的 SEO／分享標題與描述（套用全站 %s | 永裕工藝 範本）。
export const metadata: Metadata = {
  title: "作品",
  description: "瀏覽永裕工藝珠寶作品集，探索款式並洽詢作品與客製需求。",
};

export default async function WorksPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const { category } = await searchParams;
  const t = messages;

  const result = await loadCatalogue().catch(() => null);
  const allWorks = result ?? [];

  const categories = [...new Set(allWorks.map((w) => w.categoryId))];
  const works = category
    ? allWorks.filter((w) => w.categoryId === category)
    : allWorks;

  const visibleCategories = categories.length > 4 ? categories.slice(0, 3) : categories;
  const moreCategories = categories.slice(visibleCategories.length);
  const categoryLink = (id: string) => (
    <Link
      key={id}
      href={`/works?category=${encodeURIComponent(id)}`}
      aria-current={category === id ? "true" : undefined}
    >
      {categoryLabel(id)}
    </Link>
  );

  return (
    <main className="catalogue-page">
      <InnerNav />
      <div className="site-width catalogue-content">
        <header className="catalogue-heading">
          <h1>{t.works.pageTitle}</h1>
          <p>{t.works.pageSubtitle}</p>
        </header>
        {categories.length > 0 && (
          <nav className="catalogue-filters" aria-label="作品分類">
            <Link href="/works" aria-current={!category ? "true" : undefined}>{t.works.filterAll}</Link>
            {visibleCategories.map(categoryLink)}
            {moreCategories.length > 0 && (
              <details open={moreCategories.includes(category ?? "") || undefined}>
                <summary>更多分類</summary>
                <div>{moreCategories.map(categoryLink)}</div>
              </details>
            )}
          </nav>
        )}
        {works.length ? <WorksGallery works={works} /> : (
          <div style={{ borderTop: "1px solid var(--yyc-border)", paddingTop: "2rem" }}>
            <h2>{!result ? "作品暫時無法載入" : category ? "這個分類目前沒有作品" : t.works.noWorks}</h2>
            <p style={{ margin: "1rem 0 2rem", color: "var(--color-text-secondary)" }}>
              您可以直接告訴我們想找的款式、材質或尺寸。
            </p>
            <Link className="btn-cta-outline" href="/inquiry">{t.contact.inquiryBtn}</Link>
            {category && <p style={{ marginTop: "1.5rem" }}><Link href="/works">← {t.works.viewAll}</Link></p>}
          </div>
        )}
      </div>

    </main>
  );
}
