import { getWorks } from "@/lib/api";
import { categoryLabel } from "@/lib/categories";
import messages from "@/messages/zh.json";
import Link from "next/link";
import InnerNav from "@/components/ui/InnerNav";
import WorksGallery from "@/components/works/WorksGallery";
import type { Metadata } from "next";

// 作品列表頁的 SEO／分享標題與描述（套用全站 %s | 永裕工藝 範本）。
export const metadata: Metadata = {
  title: "作品",
  description: "永裕工藝手作金工精品作品集：戒指、項鍊、手環與客製珠寶，每一件都由師傅手工打造。",
};

export default async function WorksPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const { category } = await searchParams;
  const t = messages;

  const result = await getWorks({ limit: 100 }).catch(() => null);
  const allWorks = result?.items ?? [];

  const categories = [...new Set(allWorks.map((w) => w.categoryId))];
  const works = category
    ? allWorks.filter((w) => w.categoryId === category)
    : allWorks;

  return (
    <main style={{ backgroundColor: "#080706", minHeight: "100vh" }}>
      <InnerNav />
      <header style={{ padding: "clamp(7rem, 12vw, 10rem) clamp(1.5rem, 5vw, 3rem) 3rem" }}>
        <p style={{
          fontSize: "0.6875rem",
          letterSpacing: "0.25em",
          color: "rgba(196,154,90,0.75)",
          marginBottom: "1rem",
          textTransform: "uppercase",
        }}>
          CATALOGUE
        </p>
        <h1 style={{
          fontFamily: "var(--font-noto-serif-tc)",
          fontSize: "clamp(1.75rem, 4vw, 2.5rem)",
          fontWeight: 300,
          letterSpacing: "0.08em",
          color: "#E8ECF0",
          marginBottom: "0.75rem",
        }}>
          {t.works.pageTitle}
        </h1>
        <p style={{ fontSize: "0.875rem", color: "#A8A39D", letterSpacing: "0.05em" }}>
          {t.works.pageSubtitle}
        </p>
      </header>

      {/* Category filter */}
      {categories.length > 1 && (
        <div style={{
          padding: "0 clamp(1.5rem, 5vw, 3rem) 2rem",
          display: "flex",
          gap: "0.5rem",
          flexWrap: "wrap",
          borderBottom: "1px solid rgba(196,154,90,0.08)",
          marginBottom: "1rem",
        }}>
          <Link
            href="/works"
            style={{
              fontSize: "0.75rem",
              letterSpacing: "0.1em",
              color: !category ? "#C49A5A" : "rgba(232,236,240,0.6)",
              padding: "0.375rem 1.25rem",
              border: "1px solid",
              borderColor: !category ? "rgba(196,154,90,0.4)" : "rgba(196,154,90,0.1)",
              fontWeight: 300,
            }}
          >
            {t.works.filterAll}
          </Link>
          {categories.map((cat) => (
            <Link
              key={cat}
              href={`/works?category=${encodeURIComponent(cat)}`}
              style={{
                fontSize: "0.75rem",
                letterSpacing: "0.1em",
                color: category === cat ? "#C49A5A" : "rgba(232,236,240,0.6)",
                padding: "0.375rem 1.25rem",
                border: "1px solid",
                borderColor: category === cat ? "rgba(196,154,90,0.4)" : "rgba(196,154,90,0.1)",
                fontWeight: 300,
              }}
            >
              {categoryLabel(cat)}
            </Link>
          ))}
        </div>
      )}

      {/* Gallery */}
      <div style={{ padding: "0 clamp(1.5rem, 5vw, 3rem) 6rem" }}>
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
