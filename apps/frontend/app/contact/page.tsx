import Link from "next/link";
import BackButton from "@/components/ui/BackButton";
import SiteNav from "@/components/i18n/SiteNav";
import { getPublicTranslator } from "@/lib/i18n/server/loader";
import { LOCALE_REGISTRY } from "@/lib/i18n/registry";
import { BRAND_DECOR } from "@/lib/site/brand";
import { CONTACT_EMAIL, CONTACT_LINE, CONTACT_WHATSAPP, CONTACT_LINKS } from "@/lib/site/contact";

export default async function ContactPage() {
  const { t } = await getPublicTranslator(LOCALE_REGISTRY.defaultLocale);

  const channels = [
    { label: t("contact.email"), value: CONTACT_EMAIL, href: CONTACT_LINKS.email },
    { label: t("contact.line"), value: CONTACT_LINE, href: CONTACT_LINKS.line },
    { label: t("contact.whatsapp"), value: CONTACT_WHATSAPP, href: CONTACT_LINKS.whatsapp },
  ];

  return (
    <main style={{ backgroundColor: "#080706", minHeight: "100vh" }}>
      <SiteNav active="/contact" />

      <section style={{ padding: "10rem 3rem 4rem" }}>
        <div style={{ marginBottom: "1.5rem" }}><BackButton label={t("common.back")} /></div>
        <p style={{ fontSize: "0.75rem", letterSpacing: "0.2em", color: "#C49A5A", marginBottom: "1rem", textTransform: "uppercase" }} lang={BRAND_DECOR.lang}>
          {BRAND_DECOR.contactEyebrow}
        </p>
        <h1 style={{
          fontFamily: "var(--font-noto-serif-tc)", fontSize: "clamp(1.75rem, 4vw, 2.5rem)",
          fontWeight: 300, letterSpacing: "0.08em", color: "#E8ECF0", marginBottom: "1rem",
          borderLeft: "2px solid #C49A5A", paddingLeft: "1.25rem",
        }}>
          {t("contact.title")}
        </h1>
        <p style={{ fontSize: "0.875rem", color: "#A8A39D", letterSpacing: "0.05em" }}>
          {t("contact.subtitle")}
        </p>
      </section>

      {/* Two-column on desktop */}
      <section style={{ padding: "0 3rem 6rem" }}>
        <div style={{
          display: "grid",
          gridTemplateColumns: "1fr",
          gap: "4rem",
          alignItems: "start",
        }}
          className="contact-two-col"
        >
          {/* Left: contact methods */}
          <div style={{ maxWidth: "480px" }}>
            <div style={{ display: "flex", flexDirection: "column", borderTop: "1px solid rgba(196,154,90,0.08)" }}>
              {channels.map(ch => (
                <div key={ch.label} className="contact-channel" style={{
                  display: "flex", justifyContent: "space-between", alignItems: "center",
                  padding: "1.5rem 0", borderBottom: "1px solid rgba(196,154,90,0.08)",
                  transition: "border-color 0.3s ease",
                }}>
                  <span style={{ fontSize: "0.6875rem", letterSpacing: "0.15em", color: "#A8A39D", textTransform: "uppercase", minWidth: "6rem" }}>
                    {ch.label}
                  </span>
                  {ch.href ? (
                    <a href={ch.href} style={{ fontSize: "0.9375rem", color: "#E8ECF0", letterSpacing: "0.03em" }}>
                      {ch.value}
                    </a>
                  ) : (
                    <span style={{ fontSize: "0.9375rem", color: "#E8ECF0", letterSpacing: "0.03em" }}>{ch.value}</span>
                  )}
                </div>
              ))}
            </div>

            <div style={{ marginTop: "3rem" }}>
              <p style={{ fontSize: "0.75rem", letterSpacing: "0.12em", color: "#A8A39D", marginBottom: "1.25rem" }}>
                {t("contact.or")}
              </p>
              <Link href="/inquiry" className="btn-cta-outline">
                {t("contact.inquiryBtn")}
              </Link>
            </div>
          </div>

          {/* Right: workshop placeholder */}
          <div style={{
            display: "none",
            background: "#0D0C0B",
            minHeight: "320px",
            alignItems: "center",
            justifyContent: "center",
            border: "1px solid rgba(196,154,90,0.08)",
          }}
            className="contact-workshop"
          >
            <p style={{
              fontFamily: "var(--font-noto-serif-tc)",
              fontSize: "1rem",
              letterSpacing: "0.12em",
              color: "rgba(196,154,90,0.6)",
              fontWeight: 300,
            }}>
              {t("contact.workshop")}
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
