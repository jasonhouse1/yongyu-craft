import BackButton from "@/components/ui/BackButton";
import SiteNav from "@/components/i18n/SiteNav";
import { getPublicTranslator } from "@/lib/i18n/server/loader";
import { LOCALE_REGISTRY } from "@/lib/i18n/registry";
import { BRAND_DECOR, BRAND_FIGURES } from "@/lib/site/brand";

export default async function AboutPage() {
  const { t } = await getPublicTranslator(LOCALE_REGISTRY.defaultLocale);

  const values = [
    { title: t("about.value1"), body: t("about.value1Body") },
    { title: t("about.value2"), body: t("about.value2Body") },
    { title: t("about.value3"), body: t("about.value3Body") },
  ];

  const sectionLabel: React.CSSProperties = {
    fontSize: "0.75rem", letterSpacing: "0.2em", color: "#C49A5A",
    marginBottom: "1.25rem", textTransform: "uppercase",
  };

  // 數值為業務主張（待 PO 核實，見 lib/site/brand.ts）；標籤走 typed key
  const brandNumbers = BRAND_FIGURES.map((f) => ({ num: f.value, label: t(f.label) }));

  return (
    <main style={{ backgroundColor: "#080706", minHeight: "100vh" }}>
      <SiteNav active="/about" />

      {/* Hero */}
      <section style={{ padding: "10rem 3rem 5rem", maxWidth: "720px" }}>
        <div style={{ marginBottom: "1.5rem" }}><BackButton label={t("common.back")} /></div>
        <p style={{ fontSize: "0.75rem", letterSpacing: "0.5em", color: "#C49A5A", marginBottom: "1.25rem", textTransform: "uppercase" }} lang={BRAND_DECOR.lang}>
          {BRAND_DECOR.aboutEyebrow}
        </p>
        <h1 style={{
          fontFamily: "var(--font-noto-serif-tc)", fontSize: "clamp(1.75rem, 4vw, 2.5rem)",
          fontWeight: 300, letterSpacing: "0.08em", color: "#E8ECF0", marginBottom: "1rem",
          borderLeft: "2px solid #C49A5A", paddingLeft: "1.25rem",
        }}>
          {t("about.title")}
        </h1>
        <p style={{ fontSize: "1rem", color: "#A8A39D", letterSpacing: "0.08em", fontFamily: "var(--font-noto-serif-tc)", fontWeight: 300 }}>
          {t("about.subtitle")}
        </p>
      </section>

      {/* Story + Numbers: two-column on desktop */}
      <section style={{ padding: "3rem 3rem 5rem", borderTop: "1px solid rgba(196,154,90,0.08)" }}>
        <div style={{
          display: "grid",
          gridTemplateColumns: "1fr",
          gap: "4rem",
          alignItems: "start",
        }}
          className="about-two-col"
        >
          {/* Left: brand story */}
          <div>
            <p style={sectionLabel}>{t("about.story")}</p>
            <p style={{ fontSize: "0.9375rem", color: "#E8ECF0", lineHeight: 2, letterSpacing: "0.05em", opacity: 0.85, marginBottom: "3rem" }}>
              {t("about.storyBody")}
            </p>
            <p style={sectionLabel}>{t("about.craftsmanship")}</p>
            <p style={{ fontSize: "0.9375rem", color: "#E8ECF0", lineHeight: 2, letterSpacing: "0.05em", opacity: 0.85 }}>
              {t("about.craftBody")}
            </p>
          </div>

          {/* Right: brand numbers */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: "2rem" }}>
            {brandNumbers.map((item) => (
              <div key={item.num} style={{ borderLeft: "1px solid rgba(196,154,90,0.25)", paddingLeft: "1.5rem" }}>
                <p style={{
                  fontFamily: "var(--font-noto-serif-tc)",
                  fontSize: "clamp(2.5rem, 5vw, 4rem)",
                  fontWeight: 300,
                  color: "#C49A5A",
                  letterSpacing: "0.04em",
                  lineHeight: 1,
                  marginBottom: "0.5rem",
                }}>
                  {item.num}
                </p>
                <p style={{ fontSize: "0.75rem", letterSpacing: "0.2em", color: "#A8A39D", textTransform: "uppercase" }}>
                  {item.label}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Values */}
      <section style={{ padding: "3rem 3rem 8rem", borderTop: "1px solid rgba(196,154,90,0.08)" }}>
        <p style={sectionLabel}>{t("about.values")}</p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "2.5rem" }}>
          {values.map((v, i) => (
            <div key={i} style={{ borderLeft: "2px solid rgba(196,154,90,0.3)", paddingLeft: "1.25rem" }}>
              <p style={{ fontFamily: "var(--font-noto-serif-tc)", fontSize: "1rem", fontWeight: 300, letterSpacing: "0.08em", color: "#E8ECF0", marginBottom: "0.75rem" }}>
                {v.title}
              </p>
              <p style={{ fontSize: "0.8125rem", color: "#A8A39D", lineHeight: 1.9, letterSpacing: "0.03em" }}>
                {v.body}
              </p>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
