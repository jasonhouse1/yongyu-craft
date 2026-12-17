import Link from "next/link";
import type { ReactNode } from "react";
import messages from "@/messages/zh.json";

export default function InnerNav({ children }: { children?: ReactNode }) {
  return (
    <nav aria-label="主要導覽" style={{
      position: "fixed", top: 0, left: 0, right: 0, zIndex: 50,
      padding: "1.25rem clamp(1rem, 5vw, 3rem)",
      display: "flex", justifyContent: "space-between", alignItems: "center",
      backgroundColor: "color-mix(in srgb, var(--color-bg-primary) 85%, transparent)",
      backdropFilter: "blur(12px)", borderBottom: "1px solid var(--yyc-border)",
    }}>
      <Link href="/" aria-label="永裕工藝首頁" style={{ fontFamily: "var(--font-noto-serif-tc)" }}>YY</Link>
      <div style={{ display: "flex", alignItems: "center", gap: "clamp(0.875rem, 4vw, 2.5rem)" }}>
        {(["works", "about", "contact"] as const).map((path) => (
          <Link key={path} href={`/${path}`} className="nav-link-hero" style={{ fontSize: "0.875rem" }}>
            {messages.nav[path]}
          </Link>
        ))}
        {children}
      </div>
    </nav>
  );
}
