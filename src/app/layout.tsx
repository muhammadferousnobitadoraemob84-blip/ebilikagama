import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { cookies } from "next/headers";
import LayoutShell from "@/components/LayoutShell";
import { LanguageProvider } from "@/components/LanguageProvider";
import type { Language } from "@/lib/i18n";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  themeColor: "#dc2626",
  viewportFit: "cover",
};

export const metadata: Metadata = {
  title: "eBilikAgamaTV - Siaran Langsung Televisyen Malaysia",
  description: "Media Bilik Agama™ yang dibangunkan oleh Unit Hal Ehwal Islam SMJK Chung Hwa Tenom untuk memperluas dakwah Islam dikalangan murid dan ibu bapa.",
  openGraph: {
    title: "eBilikAgamaTV - Siaran Langsung Televisyen Malaysia",
    description: "Media Bilik Agama™ yang dibangunkan oleh Unit Hal Ehwal Islam SMJK Chung Hwa Tenom untuk memperluas dakwah Islam dikalangan murid dan ibu bapa.",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "eBilikAgamaTV - Siaran Langsung Televisyen Malaysia",
    description: "Media Bilik Agama™ yang dibangunkan oleh Unit Hal Ehwal Islam SMJK Chung Hwa Tenom untuk memperluas dakwah Islam dikalangan murid dan ibu bapa.",
  },
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "eBilikAgamaTV",
  },
  other: {
    "mobile-web-app-capable": "yes",
    "apple-mobile-web-app-capable": "yes",
    "apple-mobile-web-app-status-bar-style": "black-translucent",
  },
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Read the saved language from the cookie so SSR renders in the correct
  // language (removes the English flash for BM/ZH users on first paint).
  const cookieLang = (await cookies()).get("ebilikagama-lang")?.value;
  const lang: Language =
    cookieLang === "bm" || cookieLang === "zh" || cookieLang === "en"
      ? cookieLang
      : "en";
  const htmlLang = lang === "bm" ? "ms" : lang;
  return (
    <html lang={htmlLang} className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <link rel="apple-touch-icon" href="/icon-192.png" />
        {/* DNS prefetch for external services */}
        <link rel="dns-prefetch" href="https://static.twitchcdn.net" />
        <link rel="dns-prefetch" href="https://client-core.afkstatic.com" />
        <link rel="preconnect" href="https://static.twitchcdn.net" crossOrigin="anonymous" />
        {/* Preload critical font files for faster first paint */}
        <link
          rel="preload"
          href="/api/images/setting/site_logo"
          as="image"
          fetchPriority="high"
        />
      </head>
      <body className="min-h-full flex flex-col bg-black text-white">
        <LanguageProvider initialLanguage={lang}>
          <LayoutShell>{children}</LayoutShell>
        </LanguageProvider>
      </body>
    </html>
  );
}
