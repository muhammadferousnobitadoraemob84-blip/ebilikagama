"use client";

import { createContext, useContext, useState, useEffect, useCallback } from "react";
import { Language, DEFAULT_LANGUAGE, t, getLocaleCode, TranslationKey } from "@/lib/i18n";
import { trackActivity } from "@/lib/track-activity";

const STORAGE_KEY = "ebilikagama-lang";

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: TranslationKey) => string;
  locale: string;
}

const LanguageContext = createContext<LanguageContextType>({
  language: DEFAULT_LANGUAGE,
  setLanguage: () => {},
  t: (key: TranslationKey) => key,
  locale: "en-US",
});

export function useLanguage() {
  return useContext(LanguageContext);
}

function isLanguage(v: string | null | undefined): v is Language {
  return v === "en" || v === "bm" || v === "zh";
}

function readLangCookie(): Language | null {
  try {
    const m = document.cookie.match(/(?:^|;\s*)ebilikagama-lang=([^;]+)/);
    const v = m ? decodeURIComponent(m[1]) : null;
    return isLanguage(v) ? v : null;
  } catch {
    return null;
  }
}

export function LanguageProvider({
  children,
  initialLanguage,
}: {
  children: React.ReactNode;
  initialLanguage?: Language;
}) {
  // Initialise from the server-provided language (read from the cookie in the
  // root layout) so the first paint is already correct — no English flash for
  // BM/ZH users.
  const [language, setLanguageState] = useState<Language>(
    initialLanguage ?? DEFAULT_LANGUAGE
  );
  const [mounted, setMounted] = useState(false);

  // Reconcile with client storage on mount: cookie first, then localStorage
  // (covers visitors whose cookie was not present during SSR).
  useEffect(() => {
    let chosen: Language | null = readLangCookie();
    if (!chosen) {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (isLanguage(saved)) chosen = saved;
      } catch {
        // ignore
      }
    }
    if (chosen && chosen !== language) setLanguageState(chosen);
    setMounted(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update html lang attribute when language changes
  useEffect(() => {
    if (mounted) {
      document.documentElement.lang = language === "bm" ? "ms" : language;
    }
  }, [language, mounted]);

  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang);
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // ignore
    }
    try {
      // Persist in a cookie too so the server (root layout) can render the
      // correct language on the next navigation. 1 year, path=/, lax.
      document.cookie = `${STORAGE_KEY}=${lang}; path=/; max-age=31536000; samesite=lax`;
    } catch {
      // ignore
    }
    // Visitor Records: language preference change is a meaningful action.
    trackActivity("other", "language_changed", { metadata: { language: lang } });
  }, []);

  const translate = useCallback(
    (key: TranslationKey) => t(key, language),
    [language]
  );

  return (
    <LanguageContext.Provider
      value={{
        language,
        setLanguage,
        t: translate,
        locale: getLocaleCode(language),
      }}
    >
      {children}
    </LanguageContext.Provider>
  );
}
