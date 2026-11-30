"use client";

import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { useEffect, useState } from "react";

function hasAdminKey(): boolean {
  if (typeof document === "undefined") return false;
  return /(?:^|;\s*)admin_key=[^;]+/.test(document.cookie);
}

const IconGrid = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
    <rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" />
    <rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" />
  </svg>
);
const IconGem = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
    <path d="M12 3 20 9 12 21 4 9Z" /><path d="M4 9H20" /><path d="M12 3 8.5 9 12 21M12 3 15.5 9 12 21" strokeWidth="1" opacity="0.7" />
  </svg>
);
const IconMail = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
    <rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3.5 7 12 13 20.5 7" />
  </svg>
);
const IconTag = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
    <path d="M3 11 11 3h10v10l-8 8z" /><circle cx="16.5" cy="7.5" r="1.4" />
  </svg>
);

const NAV = [
  { href: "/admin", label: "控制台", Icon: IconGrid, exact: true },
  { href: "/admin/works", label: "作品", Icon: IconGem },
  { href: "/admin/inquiries", label: "詢價", Icon: IconMail },
  { href: "/admin/campaigns", label: "活動", Icon: IconTag },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const isLoginPage = pathname === "/admin/login";
  const isCurrent = (href: string, exact?: boolean) =>
    (exact ? pathname === href : pathname === href || pathname.startsWith(href + "/")) ? "page" : undefined;

  useEffect(() => {
    if (!mounted) return;
    if (!isLoginPage && !hasAdminKey()) router.replace("/admin/login");
  }, [mounted, isLoginPage, pathname, router]);

  if (mounted && !isLoginPage && !hasAdminKey()) return <div className="admin-shell" />;
  if (isLoginPage) return <div className="admin-shell">{children}</div>;

  return (
    <div className="admin-shell">
      <div className="admin-layout">
        <aside className="admin-sidebar">
          <Link href="/admin" className="admin-sidebar-brand">
            <span className="n">永裕工藝</span>
            <span className="s">Admin</span>
          </Link>
          <nav className="admin-sidebar-nav">
            {NAV.map(({ href, label, Icon, exact }) => (
              <Link key={href} href={href} className="admin-sidebar-link" aria-current={isCurrent(href, exact)}>
                <Icon />
                {label}
              </Link>
            ))}
          </nav>
          <div className="admin-sidebar-foot">
            <button
              className="admin-sidebar-logout"
              onClick={() => {
                document.cookie = "admin_key=; path=/; max-age=0";
                router.push("/admin/login");
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="M16 17l5-5-5-5M21 12H9" />
              </svg>
              登出
            </button>
          </div>
        </aside>
        <main className="admin-main">{children}</main>
      </div>
    </div>
  );
}
