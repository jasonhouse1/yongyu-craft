"use client";

import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { useEffect, useState } from "react";

function hasAdminKey(): boolean {
  if (typeof document === "undefined") return false;
  return /(?:^|;\s*)admin_key=[^;]+/.test(document.cookie);
}

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const isLoginPage = pathname === "/admin/login";
  const current = (href: string) =>
    pathname === href || pathname.startsWith(href + "/") ? "page" : undefined;

  useEffect(() => {
    if (!mounted) return;
    if (!isLoginPage && !hasAdminKey()) router.replace("/admin/login");
  }, [mounted, isLoginPage, pathname, router]);

  // Don't flash protected admin content to a visitor being redirected to login.
  if (mounted && !isLoginPage && !hasAdminKey()) {
    return <div className="admin-shell" />;
  }

  // Login page: no nav chrome, just the admin-themed shell around the form.
  if (isLoginPage) {
    return <div className="admin-shell">{children}</div>;
  }

  return (
    <div className="admin-shell">
      <nav
        className="admin-nav"
        style={{
          padding: "0 24px",
          display: "flex",
          alignItems: "center",
          gap: "28px",
          height: "52px",
        }}
      >
        <Link href="/admin" className="admin-brand">
          永裕工藝 Admin
        </Link>
        <Link href="/admin/works" className="admin-nav-link" aria-current={current("/admin/works")}>
          作品
        </Link>
        <Link href="/admin/inquiries" className="admin-nav-link" aria-current={current("/admin/inquiries")}>
          詢價
        </Link>
        <Link href="/admin/campaigns" className="admin-nav-link" aria-current={current("/admin/campaigns")}>
          活動
        </Link>
        <button
          onClick={() => {
            document.cookie = "admin_key=; path=/; max-age=0";
            router.push("/admin/login");
          }}
          className="admin-nav-link"
          style={{ marginLeft: "auto", background: "none", border: "none", cursor: "pointer" }}
        >
          登出
        </button>
      </nav>
      <main
        style={{
          padding: "32px 24px",
          maxWidth: "1100px",
          margin: "0 auto",
        }}
      >
        {children}
      </main>
    </div>
  );
}
