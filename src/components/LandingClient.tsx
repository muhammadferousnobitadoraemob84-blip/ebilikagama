"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import LanguageSelector from "@/components/LanguageSelector";

/* ──────────────────────────────────────────────────────────────────────────
   Public landing page ("the front door").

   Self-contained: it does NOT use the portal Header/Footer (LayoutShell skips
   chrome for "/"). It carries its own glass nav + footer, a trilingual copy
   table, and every call-to-action points into the gated portal (/watch) or the
   separate admin entrance (/admin/login). Unauthenticated visitors who click
   "Enter Portal" are redirected to sign-in by the edge proxy automatically.
   ────────────────────────────────────────────────────────────────────────── */

type Lang = "en" | "bm" | "zh";

interface Settings {
  site_name?: string;
  site_logo?: string;
}

const COPY: Record<Lang, Record<string, string>> = {
  en: {
    greeting: "ٱلسَّلَامُ عَلَيْكُمْ",
    nav_features: "Features",
    nav_about: "About",
    nav_enter: "Enter Portal",
    hero_badge: "Islamic Media Platform",
    hero_title: "A house of faith,\nnow on every screen.",
    hero_desc:
      "eBilikAgama brings live da'wah broadcasts, Qur'an audio, the virtual radio with azan, and JAKIM prayer times together in one serene, elegant portal.",
    hero_cta_primary: "Enter Portal",
    hero_cta_secondary: "Explore Features",
    stat_channels: "Live Channels",
    stat_prayer: "Daily Prayer Times",
    stat_radio: "Virtual Radio & Azan",
    features_kicker: "Everything in one place",
    features_title: "Crafted for the community",
    f_tv_title: "Live TV Broadcasts",
    f_tv_desc: "Watch da'wah channels and special programmes streaming live, in crisp quality.",
    f_radio_title: "Virtual Radio & Azan",
    f_radio_desc: "A continuous Islamic radio that pauses for the azan at every prayer time.",
    f_prayer_title: "JAKIM Prayer Times",
    f_prayer_desc: "Accurate daily prayer schedules synced to your JAKIM zone.",
    f_quran_title: "Qur'an Audio",
    f_quran_desc: "A growing library of beautiful recitations to listen to anywhere.",
    f_replay_title: "Replays",
    f_replay_desc: "Missed a broadcast? Revisit past programmes whenever you like.",
    f_schedule_title: "Programme Schedule",
    f_schedule_desc: "Plan ahead with a clear schedule of upcoming broadcasts.",
    about_kicker: "About the platform",
    about_title: "Expanding da'wah, with elegance and care",
    about_body:
      "eBilikAgama is an Islamic media platform developed by the Islamic Affairs Unit of SMJK Chung Hwa Tenom, created to expand Islamic da'wah among students and parents — bringing the warmth of the surau into every home.",
    cta_title: "Ready to begin?",
    cta_desc: "Step into the portal and let the broadcasts come to you.",
    cta_button: "Enter Portal",
    admin: "Admin",
    footer_tag: "Islamic media platform by the Islamic Affairs Unit, SMJK Chung Hwa Tenom.",
    footer_admin: "Admin Portal",
  },
  bm: {
    greeting: "ٱلسَّلَامُ عَلَيْكُمْ",
    nav_features: "Ciri",
    nav_about: "Tentang",
    nav_enter: "Masuk Portal",
    hero_badge: "Platform Media Islam",
    hero_title: "Rumah iman,\nkini di setiap skrin.",
    hero_desc:
      "eBilikAgama menghimpunkan siaran dakwah langsung, audio Al-Quran, radio maya berazan, dan waktu solat JAKIM dalam satu portal yang tenang dan elegan.",
    hero_cta_primary: "Masuk Portal",
    hero_cta_secondary: "Lihat Ciri",
    stat_channels: "Saluran Langsung",
    stat_prayer: "Waktu Solat Harian",
    stat_radio: "Radio Maya & Azan",
    features_kicker: "Semua dalam satu tempat",
    features_title: "Direka untuk komuniti",
    f_tv_title: "Siaran TV Langsung",
    f_tv_desc: "Tonton saluran dakwah dan program khas secara langsung dengan kualiti jernih.",
    f_radio_title: "Radio Maya & Azan",
    f_radio_desc: "Radio Islam berterusan yang berhenti untuk azan pada setiap waktu solat.",
    f_prayer_title: "Waktu Solat JAKIM",
    f_prayer_desc: "Jadual solat harian yang tepat mengikut zon JAKIM anda.",
    f_quran_title: "Audio Al-Quran",
    f_quran_desc: "Koleksi bacaan yang indah untuk didengari di mana sahaja.",
    f_replay_title: "Siaran Ulang",
    f_replay_desc: "Terlepas siaran? Tonton semula program lampau bila-bila masa.",
    f_schedule_title: "Jadual Program",
    f_schedule_desc: "Rancang awal dengan jadual siaran yang jelas.",
    about_kicker: "Tentang platform",
    about_title: "Memperluas dakwah, dengan penuh adab",
    about_body:
      "eBilikAgama ialah platform media Islam yang dibangunkan oleh Unit Hal Ehwal Islam SMJK Chung Hwa Tenom, untuk memperluas dakwah Islam dalam kalangan murid dan ibu bapa — membawa kehangatan surau ke setiap rumah.",
    cta_title: "Sedia untuk bermula?",
    cta_desc: "Masuk ke portal dan biarkan siaran datang kepada anda.",
    cta_button: "Masuk Portal",
    admin: "Admin",
    footer_tag: "Platform media Islam oleh Unit Hal Ehwal Islam, SMJK Chung Hwa Tenom.",
    footer_admin: "Portal Pentadbir",
  },
  zh: {
    greeting: "ٱلسَّلَامُ عَلَيْكُمْ",
    nav_features: "功能",
    nav_about: "关于",
    nav_enter: "进入门户",
    hero_badge: "伊斯兰媒体平台",
    hero_title: "信仰之家，\n如今触手可及。",
    hero_desc:
      "eBilikAgama 将直播宣教、古兰经音频、带宣礼的虚拟电台，以及 JAKIM 祈祷时间汇集于一个宁静而优雅的门户。",
    hero_cta_primary: "进入门户",
    hero_cta_secondary: "浏览功能",
    stat_channels: "直播频道",
    stat_prayer: "每日祈祷时间",
    stat_radio: "虚拟电台与宣礼",
    features_kicker: "一站式体验",
    features_title: "为社区而设",
    f_tv_title: "电视直播",
    f_tv_desc: "以清晰画质实时观看宣教频道与特别节目。",
    f_radio_title: "虚拟电台与宣礼",
    f_radio_desc: "持续播放的伊斯兰电台，在每个祈祷时间暂停以播放宣礼。",
    f_prayer_title: "JAKIM 祈祷时间",
    f_prayer_desc: "根据您的 JAKIM 区域同步的精准每日祈祷时间表。",
    f_quran_title: "古兰经音频",
    f_quran_desc: "不断增长的优美诵读库，随时随地聆听。",
    f_replay_title: "节目回放",
    f_replay_desc: "错过了直播？随时重温往期节目。",
    f_schedule_title: "节目时间表",
    f_schedule_desc: "提前规划，清晰掌握即将播出的节目。",
    about_kicker: "关于平台",
    about_title: "以优雅与用心，拓展宣教",
    about_body:
      "eBilikAgama 是由 SMJK Chung Hwa Tenom 伊斯兰事务组开发的伊斯兰媒体平台，旨在向学生与家长拓展伊斯兰宣教——将道堂的温暖带入每个家庭。",
    cta_title: "准备开始了吗？",
    cta_desc: "进入门户，让精彩节目来到您身边。",
    cta_button: "进入门户",
    admin: "管理员",
    footer_tag: "由 SMJK Chung Hwa Tenom 伊斯兰事务组打造的伊斯兰媒体平台。",
    footer_admin: "管理门户",
  },
};

/* Decorative eight-point Islamic star — used as a subtle watermark motif. */
function StarMotif({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} fill="none" aria-hidden>
      <path
        d="M50 2 61 24 85 15 76 39 98 50 76 61 85 85 61 76 50 98 39 76 15 85 24 61 2 50 24 39 15 15 39 24Z"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinejoin="round"
        opacity="0.9"
      />
      <circle cx="50" cy="50" r="22" stroke="currentColor" strokeWidth="1.1" opacity="0.5" />
    </svg>
  );
}

/* A centred gold divider: a thin rule flanking a small star motif.
   Used above section headings for a premium, deliberate rhythm. */
function GoldDivider({ className = "" }: { className?: string }) {
  return (
    <div className={`flex items-center justify-center gap-3 ${className}`}>
      <span className="gold-rule h-px w-10 sm:w-14" />
      <StarMotif className="w-4 h-4 text-amber-300/70" />
      <span className="gold-rule h-px w-10 sm:w-14" />
    </div>
  );
}

function Feature({
  icon,
  title,
  desc,
  href,
  index,
}: {
  icon: React.ReactNode;
  title: string;
  desc: string;
  href: string;
  index: string;
}) {
  return (
    <Link
      href={href}
      className="premium-card group flex flex-col gap-4 p-6 sm:p-7 no-underline"
    >
      {/* Faint premium index numeral in the corner */}
      <span className="pointer-events-none absolute top-4 right-6 text-5xl font-extrabold tracking-tight text-white/[0.055] group-hover:text-emerald-300/10 transition-colors select-none">
        {index}
      </span>
      <span className="relative w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-500/25 to-emerald-700/10 border border-emerald-400/25 flex items-center justify-center text-emerald-300 transition-all duration-300 group-hover:text-emerald-100 group-hover:border-amber-300/40 group-hover:shadow-[0_0_22px_rgba(16,185,129,0.28)]">
        {icon}
      </span>
      <div className="relative">
        <h3 className="text-white font-semibold text-lg mb-1.5 group-hover:text-emerald-50 transition-colors">
          {title}
        </h3>
        <p className="text-gray-400 text-sm leading-relaxed">{desc}</p>
      </div>
      <span className="relative mt-auto inline-flex items-center gap-1.5 text-amber-200/90 text-sm font-medium opacity-0 translate-x-0 group-hover:opacity-100 group-hover:translate-x-1 transition-all duration-300">
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 8l4 4m0 0l-4 4m4-4H3" />
        </svg>
      </span>
    </Link>
  );
}

export default function LandingClient() {
  const { language } = useLanguage();
  const lang: Lang = (["en", "bm", "zh"].includes(language) ? language : "en") as Lang;
  const c = COPY[lang];

  const [settings, setSettings] = useState<Settings>({});
  const [scrolled, setScrolled] = useState(false);
  const [heroImgError, setHeroImgError] = useState(false);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then((d) => setSettings(d || {}))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const siteName = settings.site_name || "eBilikAgama";

  const features = [
    {
      index: "01",
      href: "/watch#saluran-tv",
      title: c.f_tv_title,
      desc: c.f_tv_desc,
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M9 17l6-5-6-5v10z" />
          <rect x="2.5" y="4.5" width="19" height="13" rx="2.2" strokeWidth={1.6} />
          <path strokeLinecap="round" strokeWidth={1.6} d="M8 20.5h8" />
        </svg>
      ),
    },
    {
      index: "02",
      href: "/radio",
      title: c.f_radio_title,
      desc: c.f_radio_desc,
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M9 18V6l10-2v12" />
          <circle cx="6" cy="18" r="3" strokeWidth={1.6} />
          <circle cx="16" cy="16" r="3" strokeWidth={1.6} />
        </svg>
      ),
    },
    {
      index: "03",
      href: "/watch",
      title: c.f_prayer_title,
      desc: c.f_prayer_desc,
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M12 3l7 4v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V7l7-4z" />
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M12 8v4l2.5 1.5" />
        </svg>
      ),
    },
    {
      index: "04",
      href: "/watch",
      title: c.f_quran_title,
      desc: c.f_quran_desc,
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M12 6c-1.8-1.2-4-1.5-6.5-1.5V17c2.5 0 4.7.3 6.5 1.5 1.8-1.2 4-1.5 6.5-1.5V4.5C16 4.5 13.8 4.8 12 6z" />
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M12 6v12.5" />
        </svg>
      ),
    },
    {
      index: "05",
      href: "/replays",
      title: c.f_replay_title,
      desc: c.f_replay_desc,
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M3 11a9 9 0 119 9H7" />
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M3 11V6m0 5h5" />
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M11 9l4 2.5-4 2.5V9z" />
        </svg>
      ),
    },
    {
      index: "06",
      href: "/schedule",
      title: c.f_schedule_title,
      desc: c.f_schedule_desc,
      icon: (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <rect x="3.5" y="5" width="17" height="15" rx="2.2" strokeWidth={1.6} />
          <path strokeLinecap="round" strokeWidth={1.6} d="M3.5 9.5h17M8 3v4m8-4v4" />
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M7.5 13.5h4m-4 3h7" />
        </svg>
      ),
    },
  ];

  return (
    <div className="min-h-screen flex flex-col">
      {/* Thin premium tri-colour accent rule at the very top */}
      <div className="accent-bar fixed inset-x-0 top-0 h-[3px] z-[60]" aria-hidden />

      {/* ───────── Navigation ───────── */}
      <header
        className={`sticky top-0 z-50 transition-all duration-300 ${
          scrolled
            ? "bg-black/40 backdrop-blur-2xl border-b border-white/10 shadow-[0_8px_32px_rgba(0,0,0,0.25)]"
            : "bg-transparent border-b border-transparent"
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <Link href="/" className="flex items-center gap-2.5 group">
              {settings.site_logo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={settings.site_logo} alt={siteName} className="h-8 w-auto" />
              ) : (
                <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500 to-emerald-700 flex items-center justify-center text-white font-bold text-sm shadow-lg shadow-emerald-900/30">
                  ع
                </span>
              )}
              <span className="text-white font-bold text-lg tracking-tight group-hover:text-emerald-300 transition-colors">
                {siteName}
              </span>
            </Link>

            <nav className="hidden md:flex items-center gap-7">
              <a href="#features" className="text-gray-300 hover:text-white text-sm font-medium transition-colors">
                {c.nav_features}
              </a>
              <a href="#about" className="text-gray-300 hover:text-white text-sm font-medium transition-colors">
                {c.nav_about}
              </a>
              <div className="w-px h-5 bg-white/15" />
              <LanguageSelector />
              <Link
                href="/watch"
                className="inline-flex items-center gap-2 bg-gradient-to-r from-emerald-500 to-emerald-700 hover:from-emerald-400 hover:to-emerald-600 text-white font-semibold text-sm px-5 py-2.5 rounded-full border border-white/15 transition-all duration-300 shadow-lg hover:shadow-emerald-600/30 hover:-translate-y-0.5"
              >
                {c.nav_enter}
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5-5 5M6 12h12" />
                </svg>
              </Link>
            </nav>

            {/* Mobile */}
            <div className="flex md:hidden items-center gap-2">
              <LanguageSelector mobile />
              <Link
                href="/watch"
                className="inline-flex items-center gap-1.5 bg-gradient-to-r from-emerald-500 to-emerald-700 text-white font-semibold text-sm px-4 py-2 rounded-full border border-white/15"
              >
                {c.nav_enter}
              </Link>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* ───────── Hero ───────── */}
        <section className="relative overflow-hidden">
          {/* Hero background image — kept at the top of the site. Covered by
              layered gradients for legibility and to melt into the ambient
              page background. Falls back to the gradient aurora if no image is
              configured (onError hides the broken layer). */}
          {!heroImgError && (
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/api/images/setting/hero_image"
                alt=""
                aria-hidden
                onError={() => setHeroImgError(true)}
                className="hero-zoom h-full w-full object-cover object-center opacity-45"
              />
              {/* vertical fade into page bg + readability scrim */}
              <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-black/35 to-[var(--background)]" />
              {/* left-weighted scrim + subtle emerald tint for mood */}
              <div className="absolute inset-0 bg-gradient-to-tr from-emerald-950/40 via-transparent to-black/30" />
            </div>
          )}

          {/* Decorative motifs — gently floating */}
          <StarMotif className="animate-float pointer-events-none absolute -top-10 -right-10 w-72 h-72 text-emerald-400/10 hidden sm:block" />
          <StarMotif className="animate-float pointer-events-none absolute bottom-10 -left-16 w-80 h-80 text-amber-300/10 hidden lg:block [animation-delay:-4s]" />
          <div className="pointer-events-none absolute top-1/3 left-1/2 -translate-x-1/2 w-[46rem] h-[46rem] max-w-[90vw] rounded-full bg-emerald-500/5 blur-3xl" />
          {/* Soft gold halo behind the title for a premium glow */}
          <div className="pointer-events-none absolute top-28 left-1/2 -translate-x-1/2 w-[34rem] max-w-[85vw] h-40 rounded-full bg-amber-300/10 blur-[90px]" />

          <div className="animate-fade-up relative max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pt-20 pb-20 sm:pt-28 sm:pb-28 text-center">
            <p
              className="font-arabic text-3xl sm:text-4xl text-gold mb-4 select-none [text-shadow:0_2px_18px_rgba(0,0,0,0.4)]"
              dir="rtl"
            >
              {c.greeting}
            </p>

            <GoldDivider className="mb-7" />

            <div className="inline-flex items-center gap-2 bg-white/5 border border-amber-200/20 text-emerald-100 text-xs sm:text-sm font-medium px-4 py-1.5 rounded-full mb-7 backdrop-blur-xl shadow-[0_0_20px_rgba(246,221,151,0.08)]">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              {c.hero_badge}
            </div>

            <h1 className="text-4xl sm:text-5xl md:text-6xl font-extrabold text-white tracking-tight leading-[1.1] mb-6 whitespace-pre-line [text-shadow:0_2px_24px_rgba(0,0,0,0.5)]">
              {c.hero_title}
            </h1>

            <p className="text-base sm:text-lg text-gray-200/90 max-w-2xl mx-auto leading-relaxed mb-10 [text-shadow:0_1px_12px_rgba(0,0,0,0.45)]">
              {c.hero_desc}
            </p>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 sm:gap-4">
              <Link
                href="/watch"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-gradient-to-r from-emerald-500 to-emerald-700 hover:from-emerald-400 hover:to-emerald-600 text-white font-semibold text-base px-8 py-3.5 rounded-full border border-white/15 shadow-lg hover:shadow-emerald-600/30 transition-all duration-300 hover:-translate-y-0.5"
              >
                <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M8 5v14l11-7z" />
                </svg>
                {c.hero_cta_primary}
              </Link>
              <a
                href="#features"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-white/5 hover:bg-white/10 border border-white/15 text-white font-semibold text-base px-8 py-3.5 rounded-full backdrop-blur-xl transition-all duration-300"
              >
                {c.hero_cta_secondary}
              </a>
            </div>

            {/* Stat strip */}
            <div className="mt-16 grid grid-cols-1 sm:grid-cols-3 gap-4 max-w-3xl mx-auto">
              {[
                { k: "5", v: c.stat_channels },
                { k: "5", v: c.stat_prayer },
                { k: "24/7", v: c.stat_radio },
              ].map((s, i) => (
                <div key={i} className="premium-card px-5 py-5 text-center">
                  <div className="text-gold text-3xl sm:text-4xl font-extrabold tracking-tight">
                    {s.k}
                  </div>
                  <div className="text-gray-300/70 text-sm mt-1.5">{s.v}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ───────── Features ───────── */}
        <section id="features" className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-24 scroll-mt-20">
          <div className="text-center mb-12 sm:mb-16">
            <GoldDivider className="mb-4" />
            <p className="text-amber-200/80 text-sm font-semibold tracking-[0.2em] uppercase mb-3">
              {c.features_kicker}
            </p>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
              {c.features_title}
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
            {features.map((f) => (
              <Feature key={f.title} {...f} />
            ))}
          </div>
        </section>

        {/* ───────── About ───────── */}
        <section id="about" className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-20 scroll-mt-20">
          <div className="premium-card grid grid-cols-1 lg:grid-cols-5 gap-8 p-8 sm:p-12">
            <div className="lg:col-span-3">
              <p className="text-amber-200/80 text-sm font-semibold tracking-[0.2em] uppercase mb-3">
                {c.about_kicker}
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold text-white tracking-tight mb-5 leading-snug">
                {c.about_title}
              </h2>
              <p className="text-gray-300/90 text-base leading-relaxed">{c.about_body}</p>
            </div>
            <div className="lg:col-span-2 flex items-center justify-center">
              <div className="animate-float relative w-48 h-48 sm:w-56 sm:h-56">
                <StarMotif className="absolute inset-0 w-full h-full text-emerald-300/30" />
                <StarMotif className="absolute inset-0 w-full h-full text-amber-200/25 rotate-[22deg] scale-90" />
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="font-arabic text-5xl text-emerald-200/70" dir="rtl">
                    ۝
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ───────── CTA band ───────── */}
        <section className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-20 sm:pb-28">
          <div className="sheen-sweep relative overflow-hidden rounded-3xl border border-amber-200/20 bg-gradient-to-br from-emerald-600/25 via-emerald-800/10 to-red-700/15 px-6 py-12 sm:px-12 sm:py-16 text-center backdrop-blur-xl shadow-[0_24px_60px_rgba(0,0,0,0.4)]">
            <StarMotif className="animate-float pointer-events-none absolute -top-8 -right-8 w-48 h-48 text-amber-200/10" />
            <StarMotif className="animate-float pointer-events-none absolute -bottom-10 -left-10 w-44 h-44 text-emerald-300/10 [animation-delay:-5s]" />
            <h2 className="relative text-3xl sm:text-4xl font-extrabold text-white tracking-tight mb-3">
              {c.cta_title}
            </h2>
            <p className="relative text-gray-200/90 text-base sm:text-lg max-w-xl mx-auto mb-8">
              {c.cta_desc}
            </p>
            <Link
              href="/watch"
              className="relative z-10 inline-flex items-center justify-center gap-2 bg-gradient-to-r from-white to-amber-50 text-emerald-900 font-bold text-base px-8 py-3.5 rounded-full shadow-xl ring-1 ring-amber-200/40 hover:shadow-2xl hover:ring-amber-300/60 transition-all duration-300 hover:-translate-y-0.5"
            >
              {c.cta_button}
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M13 7l5 5-5 5M6 12h12" />
              </svg>
            </Link>
          </div>
        </section>
      </main>

      {/* ───────── Footer ───────── */}
      <footer className="border-t border-white/10 bg-white/[0.03] backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-6">
            <div className="flex items-center gap-2.5">
              {settings.site_logo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={settings.site_logo} alt={siteName} className="h-7 w-auto" />
              ) : (
                <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-emerald-500 to-emerald-700 flex items-center justify-center text-white font-bold text-xs">
                  ع
                </span>
              )}
              <span className="text-white font-bold">{siteName}</span>
            </div>
            <p className="text-gray-500 text-xs sm:text-sm text-center sm:text-left max-w-md">
              {c.footer_tag}
            </p>
            <Link
              href="/admin/login"
              className="inline-flex items-center gap-2 text-gray-500 hover:text-gray-200 text-sm font-medium transition-colors"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
              </svg>
              {c.footer_admin}
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
