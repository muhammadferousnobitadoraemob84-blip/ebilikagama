"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useLanguage } from "@/components/LanguageProvider";
import { setVisitorSessionId } from "@/lib/track-activity";

// Login must fail visibly instead of spinning forever if the backend or
// network hangs (cold serverless start, DB stall, lost connection).
const LOGIN_TIMEOUT_MS = 15_000;

// Entrance labels kept local (trilingual) so the admin gateway reads clearly
// without depending on portal/public translation keys.
const ENTRANCE: Record<"en" | "bm" | "zh", { title: string; sub: string; secure: string; home: string }> = {
  en: {
    title: "Admin Portal",
    sub: "Restricted area — authorised administrators only.",
    secure: "Secure sign-in",
    home: "← Back to main site",
  },
  bm: {
    title: "Portal Pentadbir",
    sub: "Kawasan terhad — pentadbir yang dibenarkan sahaja.",
    secure: "Log masuk selamat",
    home: "← Kembali ke laman utama",
  },
  zh: {
    title: "管理门户",
    sub: "受限区域——仅限授权管理员。",
    secure: "安全登录",
    home: "← 返回主站",
  },
};

export default function AdminLogin() {
  const searchParams = useSearchParams();
  const redirect = searchParams.get("redirect") || "/admin";
  const { language, setLanguage, t } = useLanguage();
  const e = ENTRANCE[(["en", "bm", "zh"].includes(language) ? language : "en") as "en" | "bm" | "zh"];

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (loading) return; // no duplicate submissions
    setError("");
    setLoading(true);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LOGIN_TIMEOUT_MS);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password, isAdmin: true }),
        signal: controller.signal,
      });

      let data: { error?: string } = {};
      try {
        data = await res.json();
      } catch {
        // Non-JSON response — fall through to !res.ok
      }

      if (!res.ok) {
        setError(data.error || "Log masuk gagal");
        return; // finally resets loading
      }

      console.log("[LOGIN] admin success → redirect", redirect);
      setLoading(false);
      // Visitor Records: remember the visitor session hint for this login.
      try {
        const okData = data as { vsid?: string | null };
        setVisitorSessionId(okData.vsid ?? null);
      } catch {
        // non-fatal
      }
      // Full document load: the client router cache may hold a pre-login
      // prefetch of the target that was captured as a 307 redirect to the
      // sign-in page; replaying it would strand the admin after login.
      window.location.replace(redirect);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setError(t("sign_in_error_timeout"));
      } else {
        setError(t("sign_in_error_network"));
      }
    } finally {
      clearTimeout(timer);
      setLoading(false); // always reset: success, failure, or timeout
    }
  };

  return (
    <div className="relative min-h-screen flex items-center justify-center px-4 overflow-hidden bg-[#070709]">
      {/* Admin control-surface backdrop — deliberately distinct from the
          public (emerald) landing: a dark red vignette + fine grid. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.6]"
        style={{
          backgroundImage:
            "radial-gradient(900px 600px at 50% -10%, rgba(220,38,38,0.22), transparent 60%), radial-gradient(700px 500px at 100% 110%, rgba(120,20,20,0.18), transparent 60%)",
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.05]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.6) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.6) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
          maskImage: "radial-gradient(circle at 50% 40%, black, transparent 75%)",
          WebkitMaskImage: "radial-gradient(circle at 50% 40%, black, transparent 75%)",
        }}
      />

      <div className="relative w-full max-w-md">
        {/* Language switcher */}
        <div className="flex justify-center gap-2 mb-7">
          {["en", "bm", "zh"].map((lang) => (
            <button
              key={lang}
              type="button"
              onClick={() => setLanguage(lang as "en" | "bm" | "zh")}
              className={`px-3 py-1 text-sm rounded-lg border transition-colors ${
                language === lang
                  ? "bg-red-600/20 border-red-500/40 text-white"
                  : "bg-white/5 border-white/10 text-gray-400 hover:bg-white/10 hover:text-white"
              }`}
            >
              {lang === "bm" ? "Bahasa Melayu" : lang === "zh" ? "中文" : "English"}
            </button>
          ))}
        </div>

        {/* Branded admin header */}
        <div className="text-center mb-8">
          <div className="relative mx-auto mb-5 w-16 h-16">
            <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-red-600 to-red-900 shadow-lg shadow-red-900/40" />
            <div className="absolute inset-0 flex items-center justify-center text-white">
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 3l7 3v5c0 4.2-2.9 7.3-7 8.6C7.9 18.3 5 15.2 5 11V6l7-3z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9.5 12l1.8 1.8L15 10" />
              </svg>
            </div>
          </div>
          <h1 className="text-white text-2xl font-bold tracking-tight">{e.title}</h1>
          <p className="text-gray-400 mt-2 text-sm">{e.sub}</p>
        </div>

        {/* Login Form */}
        <form
          onSubmit={handleSubmit}
          className="space-y-5 bg-white/[0.05] backdrop-blur-2xl rounded-3xl border border-red-500/15 p-6 shadow-[0_20px_60px_rgba(0,0,0,0.5)]"
        >
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-red-300/70 font-semibold">
            <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse" />
            {e.secure}
          </div>

          {error && (
            <div className="bg-red-600/10 border border-red-600/30 text-red-400 px-4 py-3 rounded-xl text-sm flex items-center gap-2">
              <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
              {error}
            </div>
          )}

          <div>
            <label className="block text-gray-300 text-sm font-medium mb-2">
              {t("sign_in_username_label")}
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <svg className="w-5 h-5 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
              </div>
              <input
                type="text"
                value={username}
                onChange={(ev) => setUsername(ev.target.value)}
                className="admin-input pl-10!"
                placeholder="Masukkan username"
                required
                autoComplete="username"
                autoFocus
              />
            </div>
          </div>

          <div>
            <label className="block text-gray-300 text-sm font-medium mb-2">
              {t("sign_in_password_label")}
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <svg className="w-5 h-5 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                </svg>
              </div>
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(ev) => setPassword(ev.target.value)}
                className="admin-input pl-10! pr-10!"
                placeholder="Masukkan kata laluan"
                required
                autoComplete="current-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-500 hover:text-gray-300 transition-colors"
                tabIndex={-1}
              >
                {showPassword ? (
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                  </svg>
                ) : (
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                  </svg>
                )}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full admin-btn admin-btn-primary py-3 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? (
              <span className="flex items-center justify-center gap-2">
                <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                Sedang log masuk...
              </span>
            ) : (
              t("sign_in_button")
            )}
          </button>
        </form>

        <div className="mt-6 flex items-center justify-center gap-5 text-sm">
          <a href="/" className="text-gray-500 hover:text-gray-300 transition-colors">
            {e.home}
          </a>
          <span className="w-px h-4 bg-white/10" />
          <a href="/sign-in" className="text-gray-500 hover:text-gray-300 transition-colors">
            {t("sign_in_button")}
          </a>
        </div>
      </div>
    </div>
  );
}
