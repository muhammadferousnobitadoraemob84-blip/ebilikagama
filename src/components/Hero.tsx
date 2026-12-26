"use client";

import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";

interface Settings {
  hero_title?: string;
  hero_description?: string;
  hero_image?: string;
}

interface HeroProps {
  settings?: Settings;
  translations?: {
    hero_badge: string;
    hero_cta: string;
    hero_title_fallback: string;
    hero_desc_fallback: string;
  };
}

// One greeting animation per login per browser tab. The marker stores the
// userId it was shown for: refreshing the homepage stays silent, but a
// different account signing in on the same tab always gets its own greeting
// (no stale User A name for User B).
const GREETING_SHOWN_KEY = "ebilikagama-greeting-shown";

// IN 0.6s → hold ~0.7s → OUT 0.9s ≈ 2.2s total (within the 1.5–3s target).
const GREETING_OUT_AT_MS = 1300;
const GREETING_DONE_AT_MS = 2300;

interface GreetingProfile {
  userId: string;
  fullName: string;
}

export default function Hero({ settings = {}, translations }: HeroProps) {
  const tr = translations || {
    hero_badge: "Live Broadcast",
    hero_cta: "Start Watching",
    hero_title_fallback: "eBilikAgamaTV",
    hero_desc_fallback: "Islamic media platform developed by the Islamic Affairs Unit of SMJK Chung Hwa Tenom to expand Islamic dakwah among students and parents.",
  };
  const { t } = useLanguage();

  const [greeting, setGreeting] = useState<GreetingProfile | null>(null);
  const [greetingLeaving, setGreetingLeaving] = useState(false);
  const [greetingDone, setGreetingDone] = useState(true);
  // True only when the greeting text wraps taller than the brand title box
  // (long names on narrow screens). The brand box keeps its exact height —
  // instead the badge/description fade out briefly so the extra lines are
  // never clipped or overlapped. Restore is automatic when the greeting ends.
  const [greetingOverflow, setGreetingOverflow] = useState(false);
  const timersRef = useRef<number[]>([]);
  const brandTitleRef = useRef<HTMLHeadingElement>(null);
  const greetingSpanRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        // Same session-verified endpoint the Header uses — the name comes
        // from the server-side session, never from client-provided data.
        const res = await fetch("/api/auth/admin-profile", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!data?.loggedIn || !data.fullName || cancelled) return;

        const userId = String(data.userId ?? "");
        try {
          if (userId && sessionStorage.getItem(GREETING_SHOWN_KEY) === userId) {
            return; // already greeted for this account in this tab
          }
        } catch {
          // sessionStorage unavailable — fall through and show the greeting
        }

        if (cancelled) return;
        try {
          sessionStorage.setItem(GREETING_SHOWN_KEY, userId);
        } catch {
          // ignore — worst case the greeting replays on refresh
        }

        setGreetingDone(false);
        setGreeting({ userId, fullName: data.fullName });

        // After the greeting paints, check whether it wrapped taller than the
        // brand title (multi-line long names on mobile). If so, fade the
        // neighbouring rows for the duration of the greeting so nothing
        // overlaps. No layout properties change — zero shift.
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (cancelled) return;
            const brandH = brandTitleRef.current?.offsetHeight ?? 0;
            const spanH = greetingSpanRef.current?.offsetHeight ?? 0;
            if (spanH > brandH + 4) setGreetingOverflow(true);
          }),
        );

        timersRef.current.push(
          window.setTimeout(() => {
            if (!cancelled) setGreetingLeaving(true);
          }, GREETING_OUT_AT_MS),
          window.setTimeout(() => {
            if (!cancelled) {
              setGreetingDone(true);
              setGreetingOverflow(false); // restore badge/description
            }
          }, GREETING_DONE_AT_MS),
        );
      } catch {
        // Profile check failed (offline / 5xx): skip the greeting silently —
        // the default branding is already in place either way.
      }
    })();

    return () => {
      cancelled = true;
      for (const id of timersRef.current) window.clearTimeout(id);
      timersRef.current = [];
    };
  }, []);

  const greetingActive = !greetingDone && greeting !== null;
  const brandTitle = settings.hero_title || tr.hero_title_fallback;

  return (
    <section className="relative h-[46vh] sm:h-[56vh] md:h-[64vh] min-h-[320px] sm:min-h-[380px] md:min-h-[440px] flex items-center justify-center overflow-hidden">
      {/* Background — same uploaded hero image, with a gentle Ken Burns zoom */}
      <div className="absolute inset-0">
        {settings.hero_image ? (
          <img
            src={settings.hero_image}
            alt=""
            className="w-full h-full object-cover hero-zoom"
            fetchPriority="high"
            decoding="async"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-gray-950 via-gray-900 to-emerald-950/30" />
        )}
        {/* Cinematic layered overlays — depth + text legibility */}
        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/55 to-black/20" />
        <div className="absolute inset-0 bg-gradient-to-r from-black/75 via-black/25 to-transparent" />
        {/* Warm gold glow, top-centre */}
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-[72%] h-56 bg-[radial-gradient(ellipse_at_center,rgba(246,221,151,0.15),transparent_70%)]" />
        {/* Soft vignette */}
        <div className="absolute inset-0 shadow-[inset_0_0_180px_64px_rgba(0,0,0,0.6)]" />
      </div>

      {/* Ambient emerald + gold motifs */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/4 left-[12%] w-64 h-64 bg-emerald-500/10 rounded-full blur-3xl animate-pulse" />
        <div className="absolute bottom-[18%] right-[14%] w-80 h-80 bg-amber-400/[0.08] rounded-full blur-3xl animate-pulse delay-1000" />
      </div>

      {/* Content */}
      <div className="relative z-10 text-center max-w-4xl mx-auto px-4 sm:px-6 animate-fade-up">
        <div
          className={`inline-flex items-center gap-2 glass text-emerald-100 font-medium px-4 sm:px-5 py-1.5 sm:py-2 rounded-full mb-5 sm:mb-7 shadow-lg transition-opacity duration-500 ${
            greetingOverflow ? "opacity-0" : "opacity-100"
          }`}
        >
          <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 bg-red-500 rounded-full animate-pulse shadow-[0_0_8px_rgba(239,68,68,0.9)]" />
          <span className="uppercase tracking-[0.15em] text-[10px] sm:text-xs">{tr.hero_badge}</span>
        </div>

        {/* Title box. The brand <h1> keeps its exact place in the layout; a
            greeting overlay is absolutely stacked over the identical box and
            the brand text is merely faded out while the greeting shows, so
            nothing shifts, scrolls, or overflows. */}
        <div className="relative mb-3 sm:mb-6">
          <h1
            ref={brandTitleRef}
            aria-hidden={greetingActive}
            className={`text-3xl sm:text-5xl md:text-6xl lg:text-7xl font-extrabold text-white tracking-tight leading-[1.05] [text-shadow:0_2px_30px_rgba(0,0,0,0.55)] transition-opacity duration-500 ${
              greetingActive ? "opacity-0" : "opacity-100"
            }`}
          >
            {brandTitle}
          </h1>

          {greetingActive && greeting && (
            <h1
              aria-live="polite"
              className={`absolute inset-0 flex items-center justify-center text-center text-3xl sm:text-5xl md:text-6xl lg:text-7xl font-extrabold text-white tracking-tight leading-[1.05] [text-shadow:0_2px_30px_rgba(0,0,0,0.55)] ${
                greetingLeaving ? "animate-greeting-out" : "animate-greeting-in"
              }`}
            >
              <span ref={greetingSpanRef}>
                {t("greeting_assalamualaikum")}, {greeting.fullName}.
              </span>
            </h1>
          )}
        </div>

        {/* Gold hairline divider */}
        <div
          className={`mx-auto mb-4 sm:mb-6 h-px w-24 sm:w-40 gold-rule transition-opacity duration-500 ${
            greetingOverflow ? "opacity-0" : "opacity-80"
          }`}
        />

        <p
          className={`text-sm sm:text-lg md:text-xl text-gray-200/90 max-w-2xl mx-auto mb-6 sm:mb-9 leading-relaxed transition-opacity duration-500 ${
            greetingOverflow ? "opacity-0" : "opacity-100"
          }`}
        >
          {settings.hero_description || tr.hero_desc_fallback}
        </p>

        <a
          href="#saluran-tv"
          className="group inline-flex items-center gap-2.5 bg-gradient-to-r from-emerald-500 to-emerald-700 hover:from-emerald-400 hover:to-emerald-600 text-white font-semibold text-sm sm:text-base px-8 sm:px-10 py-3 sm:py-4 rounded-full ring-1 ring-amber-200/40 shadow-[0_10px_30px_rgba(16,185,129,0.35)] hover:shadow-[0_16px_42px_rgba(16,185,129,0.45)] transition-all duration-300 transform hover:-translate-y-0.5"
        >
          <svg className="w-4 h-4 sm:w-5 sm:h-5 transition-transform duration-300 group-hover:scale-110" fill="currentColor" viewBox="0 0 24 24">
            <path d="M8 5v14l11-7z" />
          </svg>
          {tr.hero_cta}
        </a>
      </div>
    </section>
  );
}
