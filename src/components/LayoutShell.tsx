"use client";

import { usePathname } from "next/navigation";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import PageLoader from "@/components/PageLoader";
import ConnectionBanner from "@/components/ConnectionBanner";

export default function LayoutShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isAdmin = pathname.startsWith("/admin");

  // Login page gets no chrome at all
  if (pathname === "/admin/login") {
    return <>{children}</>;
  }

  // Public landing page ("/"): renders its own nav + footer, so it stays
  // visually separate from both the TV portal (/watch) and the admin area.
  // No portal chrome (header/footer/connection banner) — it is a static
  // front door, not part of the realtime portal.
  if (pathname === "/") {
    return <>{children}</>;
  }

  // Other admin pages get no public header/footer (admin has its own layout)
  if (isAdmin) {
    return (
      <>
        <ConnectionBanner />
        {children}
      </>
    );
  }

  // Public pages get full chrome + loading overlay
  return (
    <>
      <PageLoader />
      <Header />
      <main className="flex-1">{children}</main>
      <Footer />
      <ConnectionBanner />
    </>
  );
}
