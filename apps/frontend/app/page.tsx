import { Suspense } from "react";
import InnerNav from "@/components/ui/InnerNav";
import { getWorks } from "@/lib/api";
import WorksGallery from "@/components/works/WorksGallery";
import Link from "next/link";
import RingHero from "@/components/hero/RingHero";
import CraftSection from "@/components/hero/CraftSection";

export default function HomePage() {
  return (
    <main style={{ backgroundColor: "#080706" }}>
      <InnerNav />
      <RingHero />
      <CraftSection />
      <Suspense><SelectedWorks /></Suspense>
    </main>
  );
}

async function SelectedWorks() {
  const { items: works } = await getWorks({ limit: 3 }).catch(() => ({
    items: [],
  }));

  return (
    <section className="site-width home-selected">
        <p style={{
          fontSize: "0.75rem",
          letterSpacing: "0.5em",
          color: "#C49A5A",
          marginBottom: "3rem",
          textTransform: "uppercase",
        }}>
          精選作品
        </p>
        {works.length > 0 ? (
          <WorksGallery works={works} />
        ) : (
          <div style={{ paddingTop: "1rem", borderTop: "1px solid rgba(196,154,90,0.12)" }}>
            <p style={{
              fontFamily: "var(--font-noto-serif-tc)",
              fontSize: "1.25rem",
              color: "#F0EBE0",
              letterSpacing: "0.08em",
              marginTop: "2rem",
              marginBottom: "0.75rem",
            }}>
              精選作品即將呈現
            </p>
            <p style={{
              fontSize: "0.9375rem",
              color: "#B8B3AD",
              lineHeight: 1.8,
              marginBottom: "2rem",
              maxWidth: "42ch",
            }}>
              歡迎瀏覽永裕工藝的珠寶作品，或與我們談談您想詢問的款式。
            </p>
            <Link
              href="/works"
              className="nav-link-hero"
              style={{
                fontSize: "0.9rem",
                letterSpacing: "0.2em",
                color: "#C49A5A",
                textTransform: "uppercase",
              }}
            >
              瀏覽全部作品 →
            </Link>
          </div>
        )}
      </section>
  );
}
