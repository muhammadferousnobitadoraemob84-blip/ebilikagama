"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useLanguage } from "@/components/LanguageProvider";
import LanguageSelector from "@/components/LanguageSelector";
import { clearVisitorSessionId, getVisitorSessionId } from "@/lib/track-activity";

interface Settings {
  site_name?: string;
  site_logo?: string;
}

interface UserProfile {
  loggedIn: boolean;
  username?: string;
  fullName?: string;
  profilePhoto?: string | null;
  role?: string;
  // True only when the server itself responded 200 and positively said the
  // user is logged out. A network failure or 5xx leaves this undefined —
  // ambiguous — and must never evict an authenticated user mid-session.
  definitive?: boolean;
}

// Cross-tab logout: bumped in localStorage when any tab logs out. Other
// tabs observe the change and re-check the (now invalid) session instead
// of trusting stale UI state.
export const AUTH_EPOCH_KEY = "ebilikagama-auth-epoch";

// Cache settings to avoid refetching on every render
let cachedSettings: Settings | null = null;
let settingsFetchPromise: Promise<Settings> | null = null;

// Clear settings cache — called after admin saves settings
export function clearSettingsCache() {
  cachedSettings = null;
  settingsFetchPromise = null;
}

function getSettings(): Promise<Settings> {
  if (cachedSettings) return Promise.resolve(cachedSettings);
  if (settingsFetchPromise) return settingsFetchPromise;

  settingsFetchPromise = fetch("/api/settings")
    .then((r) => r.json())
    .then((data) => {
      cachedSettings = data;
      return data;
    })
    .catch(() => ({} as Settings));

  return settingsFetchPromise;
}

// Cache user profile (any authenticated role: user / admin / owner)
let cachedProfile: UserProfile | null = null;
let profileFetchPromise: Promise<UserProfile> | null = null;

function getProfile(): Promise<UserProfile> {
  if (cachedProfile) return Promise.resolve(cachedProfile);
  if (profileFetchPromise) return profileFetchPromise;

  profileFetchPromise = fetch("/api/auth/admin-profile")
    .then((r) => r.json())
    .then((data) => {
      cachedProfile = data;
      return data;
    })
    .catch(() => ({ loggedIn: false } as UserProfile));

  return profileFetchPromise;
}

// Always hits the server (cache is cleared by the caller). Distinguishes a
// definitive "logged out" verdict (200) from an ambiguous failure (network
// error / 5xx) so transient outages never evict a valid session.
async function getProfileFresh(): Promise<UserProfile> {
  try {
    const res = await fetch("/api/auth/admin-profile", { cache: "no-store" });
    if (res.status === 503 || res.status === 502 || res.status === 504) {
      // Auth check temporarily unavailable — keep current UI state, do not
      // evict. On the very first load (no cached profile yet) show logged-out
      // chrome rather than spinning forever; no redirect happens because
      // definitive is false.
      return { loggedIn: false };
    }
    const data = await res.json();
    if (res.ok) {
      const profile: UserProfile = { ...data, definitive: !data.loggedIn };
      cachedProfile = profile;
      return profile;
    }
    // Unexpected non-OK response: ambiguous, keep current state.
    return { loggedIn: false };
  } catch {
    // Network error: ambiguous, keep current state.
    return { loggedIn: false };
  }
}

function clearProfileCache() {
  cachedProfile = null;
  profileFetchPromise = null;
}

function isAdminRole(role?: string | null): boolean {
  if (!role) return false;
  const normalized = role.toLowerCase();
  return normalized === "admin" || normalized === "owner";
}

export default function Header() {
  const [settings, setSettings] = useState<Settings>(cachedSettings || {});
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(cachedProfile);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  // Global search (spec §16)
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [searchResults, setSearchResults] = useState<{ type: string; id: string; title: string; subtitle: string; href: string }[]>([]);
  const searchDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Unread announcement count (spec §12)
  const [unread, setUnread] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);
  const logoutInFlight = useRef(false);
  const router = useRouter();
  const pathname = usePathname();
  const { t } = useLanguage();

  const authenticated = profile?.loggedIn === true;
  const admin = authenticated && isAdminRole(profile?.role);
  // Guest (or session-unknown): suppress prefetching of protected routes.
  // While logged out, prefetching "/" (logo/nav links) stores a cached 307
  // redirect to /sign-in in the client router cache; after a later login a
  // client-side navigation to "/" replays that cached redirect and strands
  // the newly signed-in user on the sign-in page with the PREVIOUS user's
  // header identity. Prefetching is safe only for authenticated sessions.
  const isGuest = profile?.loggedIn !== true;

  useEffect(() => {
    getSettings().then(setSettings);

    const handleSettingsChanged = () => {
      clearSettingsCache();
      getSettings().then(setSettings);
    };
    window.addEventListener("settings-changed", handleSettingsChanged);
    return () =>
      window.removeEventListener("settings-changed", handleSettingsChanged);
  }, []);

  // Session state must track navigation. The Header lives in the root layout
  // and does NOT remount on client-side route changes, so a profile cached
  // while viewing /sign-in would otherwise stick after a successful login
  // pushes to "/" (user stuck appearing logged out). Re-verify whenever the
  // pathname changes, and only treat a *definitive* server verdict as
  // "logged out" — never a network/5xx blip, which must not evict an
  // authenticated user mid-session.
  useEffect(() => {
    let cancelled = false;

    // Never trust the module cache across navigation boundaries: clear it so
    // getProfile() performs a real server check for the new page. On the
    // sign-in pages there is nothing to verify — the user just logged out or
    // has not logged in yet.
    const onSignInPage =
      pathname === "/sign-in" || pathname === "/admin/login";
    if (!onSignInPage) {
      clearProfileCache();
    }

    const apply = (p: UserProfile) => {
      if (cancelled) return;
      setProfile(p);
      // Server-side session check: the edge proxy only verifies the JWT
      // signature, but a revoked session (logout/password reset/disable)
      // fails deep validation in the API. If the server definitively says
      // logged-out while we are on a protected page, the token is stale —
      // leave. A failed/ambiguous fetch (network error, 5xx) resolves to
      // loggedIn:false too, so only evict when the response was genuinely
      // a 200 with loggedIn:false (isDefinitive below).
      if (!p.loggedIn && p.definitive === true) {
        const path = window.location.pathname;
        const isPublicPage =
          path === "/sign-in" ||
          path === "/admin/login" ||
          path.startsWith("/blocked");
        if (!isPublicPage) {
          window.location.replace("/sign-in?loggedOut=1");
        }
      }
    };

    if (onSignInPage) {
      getProfile().then(apply);
    } else {
      getProfileFresh().then(apply);
    }

    return () => {
      cancelled = true;
    };
  }, [pathname]);

  // Close the account menu on outside click / Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  // Cross-tab session invalidation: another tab logged out → re-verify and
  // leave protected pages instead of trusting stale UI state.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== AUTH_EPOCH_KEY) return;
      clearProfileCache();
      getProfile().then((p) => {
        setProfile(p);
        if (!p.loggedIn) {
          setMenuOpen(false);
          router.refresh();
        }
      });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [router]);

  const performLogout = async () => {
    if (logoutInFlight.current) return; // prevent duplicate logout requests
    logoutInFlight.current = true;
    setConfirmOpen(false);
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vsid: getVisitorSessionId() }),
      });
    } catch {
      // Network failure must not trap the user: still clear local state.
    } finally {
      clearVisitorSessionId();
      clearProfileCache();
      // Notify other tabs that the session ended
      try {
        localStorage.setItem(AUTH_EPOCH_KEY, String(Date.now()));
        localStorage.removeItem(AUTH_EPOCH_KEY);
      } catch {
        // storage unavailable — single-tab still works
      }
      setLoggingOut(false);
      // Full navigation (not client-side push) so protected pages are
      // re-verified server-side and Back cannot restore a stale session.
      const target = `/sign-in?loggedOut=1`;
      window.location.replace(target);
    }
  };

  // ── Global search (debounced, permission-respecting server endpoint) ──
  const runSearch = (q: string) => {
    setSearchQ(q);
    if (searchDebounce.current) clearTimeout(searchDebounce.current);
    if (q.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    searchDebounce.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
        if (res.ok) {
          const d = await res.json();
          setSearchResults(d.results ?? []);
        }
      } catch {
        // transient
      }
    }, 300);
  };

  // ── Unread notifications badge (polls gently, only when signed in) ──
  useEffect(() => {
    if (!authenticated) {
      setUnread(0);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/api/notifications?scope=mine", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const d = await res.json();
        setUnread((d.rows ?? []).filter((n: { readAt: string | null }) => !n.readAt).length);
      } catch {
        // transient
      }
    };
    load();
    const id = setInterval(load, 60_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [authenticated, pathname]);

  const siteName = settings.site_name || "eBilikAgamaTV";

  return (
    <header className="sticky top-0 z-50 bg-black/40 backdrop-blur-2xl border-b border-white/10 shadow-[0_8px_32px_rgba(0,0,0,0.25)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-14 sm:h-16">
          {/* Logo */}
          <Link href="/watch" className="flex items-center gap-2.5 group" prefetch={!isGuest}>
            {settings.site_logo ? (
              <img
                src={settings.site_logo}
                alt={siteName}
                className="h-7 sm:h-8 w-auto"
              />
            ) : (
              <div className="w-7 h-7 sm:w-8 sm:h-8 bg-gradient-to-br from-red-600 to-red-800 rounded-lg flex items-center justify-center text-white font-bold text-xs sm:text-sm">
                MS
              </div>
            )}
            <span className="text-white font-bold text-base sm:text-lg group-hover:text-red-400 transition-colors">
              {siteName}
            </span>
          </Link>

          {/* Desktop Nav + Language + Admin Profile */}
          <nav className="hidden md:flex items-center gap-5 lg:gap-6">
            <Link
              href="/watch"
              className="text-gray-300 hover:text-white transition-colors text-sm font-medium"
              prefetch={!isGuest}
            >
              {t("nav_home")}
            </Link>
            <Link
              href="/watch#saluran-tv"
              className="text-gray-300 hover:text-white transition-colors text-sm font-medium"
              prefetch={!isGuest}
            >
              {t("nav_saluran_tv")}
            </Link>
            <Link
              href="/radio"
              className="text-gray-300 hover:text-white transition-colors text-sm font-medium"
              prefetch={!isGuest}
            >
              {t("nav_radio")}
            </Link>
            <Link
              href="/watch#saluran-khas"
              className="text-gray-300 hover:text-white transition-colors text-sm font-medium"
              prefetch={!isGuest}
            >
              {t("nav_saluran_khas")}
            </Link>
            <Link
              href="/schedule"
              className="text-gray-300 hover:text-white transition-colors text-sm font-medium"
              prefetch={!isGuest}
            >
              {t("nav_schedule")}
            </Link>

            <div className="w-px h-5 bg-white/10" />

            {/* Global search icon (authenticated only) */}
            {authenticated && (
              <div className="relative">
                <button
                  onClick={() => setSearchOpen((v) => !v)}
                  className="text-gray-400 hover:text-white p-1.5"
                  aria-label={t("gs_title")}
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                </button>
                {searchOpen && (
                  <div className="absolute right-0 top-full mt-2 w-80 max-w-[85vw] bg-black/50 backdrop-blur-2xl border border-white/15 rounded-2xl shadow-2xl z-50 overflow-hidden">
                    <div className="p-3 border-b border-white/10">
                      <input
                        autoFocus
                        value={searchQ}
                        onChange={(e) => runSearch(e.target.value)}
                        placeholder={t("gs_placeholder")}
                        className="w-full bg-white/5 border border-white/15 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-red-400/70 placeholder-gray-500"
                      />
                    </div>
                    <div className="max-h-80 overflow-y-auto">
                      {searchResults.length === 0 ? (
                        <p className="text-gray-500 text-xs text-center py-6">{searchQ.length >= 2 ? t("gs_no_results") : t("gs_hint")}</p>
                      ) : (
                        searchResults.map((r) => (
                          <a
                            key={`${r.type}-${r.id}`}
                            href={r.href}
                            onClick={() => { setSearchOpen(false); setSearchQ(""); setSearchResults([]); }}
                            className="flex items-center gap-3 px-4 py-2.5 hover:bg-white/5 transition-colors"
                          >
                            <span className="text-[10px] uppercase font-bold text-red-400/80 bg-red-600/10 border border-red-600/20 px-1.5 py-0.5 rounded flex-shrink-0">{t(`gs_type_${r.type}` as never)}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-white text-sm truncate">{r.title}</span>
                              <span className="block text-gray-500 text-xs truncate">{r.subtitle}</span>
                            </span>
                          </a>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Notification bell (authenticated only) */}
            {authenticated && (
              <button
                onClick={() => router.push("/notifications")}
                className="relative text-gray-400 hover:text-white p-1.5"
                aria-label={t("nc_title")}
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1h6z" />
                </svg>
                {unread > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 bg-red-600 text-white text-[9px] font-bold rounded-full flex items-center justify-center">
                    {unread > 9 ? "9+" : unread}
                  </span>
                )}
              </button>
            )}

            <LanguageSelector />

            {/* Account menu — shown for ANY authenticated user (user, admin,
                owner). Logout lives here for everyone; admins additionally
                get the Admin Panel entry. */}
            {authenticated && (
              <div className="relative ml-2" ref={menuRef}>
                <button
                  onClick={() => setMenuOpen(!menuOpen)}
                  className="flex items-center gap-2 group"
                  aria-label={t("sign_out")}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                >
                  {profile?.profilePhoto ? (
                    <img
                      src={profile.profilePhoto}
                      alt={profile.fullName || profile.username || "User"}
                      className={`w-8 h-8 rounded-full object-cover border-2 transition-colors ${
                        admin ? "border-red-500/50 group-hover:border-red-500" : "border-white/20 group-hover:border-white/50"
                      }`}
                    />
                  ) : (
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center text-white font-bold text-xs border-2 transition-colors ${
                        admin
                          ? "bg-gradient-to-br from-red-600 to-red-800 border-red-500/50 group-hover:border-red-500"
                          : "bg-gradient-to-br from-gray-600 to-gray-700 border-white/20 group-hover:border-white/50"
                      }`}
                    >
                      {(profile?.fullName || profile?.username || "U").charAt(0).toUpperCase()}
                    </div>
                  )}
                </button>

                {menuOpen && (
                  <div
                    className="absolute right-0 top-full mt-2 w-56 bg-black/50 backdrop-blur-2xl border border-white/15 rounded-2xl shadow-2xl z-50 overflow-hidden"
                    role="menu"
                  >
                    <div className="px-4 py-3 border-b border-white/10">
                      <p className="text-white text-sm font-medium truncate">
                        {profile?.fullName || profile?.username || "User"}
                      </p>
                      <p className="text-gray-400 text-xs truncate">
                        {profile?.username || ""}
                      </p>
                    </div>
                    <div className="py-1">
                      {/* My Profile + My Favorites (all authenticated users) */}
                      <Link
                        href="/profile"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-3 px-4 py-2.5 text-sm text-gray-200 hover:bg-white/10 hover:text-white transition-colors"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                        </svg>
                        {t("mp_title")}
                      </Link>
                      <Link
                        href="/favorites"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-3 px-4 py-2.5 text-sm text-gray-200 hover:bg-white/10 hover:text-white transition-colors"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
                        </svg>
                        {t("fav_title")}
                      </Link>
                      <div className="border-t border-white/10 my-1" />
                      {admin && (
                        <>
                          <Link
                            href="/admin"
                            onClick={() => setMenuOpen(false)}
                            className="flex items-center gap-3 px-4 py-2.5 text-sm text-gray-200 hover:bg-white/10 hover:text-white transition-colors"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                            </svg>
                            Admin Panel
                          </Link>
                          <div className="border-t border-white/10 my-1" />
                        </>
                      )}
                      <button
                        onClick={() => {
                          setMenuOpen(false);
                          setConfirmOpen(true);
                        }}
                        disabled={loggingOut}
                        className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-gray-200 hover:bg-white/10 hover:text-white transition-colors text-left disabled:opacity-50"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1m0 0h4m4 0l-4 4m4-4l-4-4" />
                        </svg>
                        {t("sign_out")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </nav>

          {/* Mobile right buttons */}
          <div className="flex items-center gap-2 md:hidden">
            {/* Mobile account avatar — opens the shared account menu (works
                for normal users AND admins). */}
            {authenticated && (
              <button
                onClick={() => setMenuOpen(!menuOpen)}
                className="mr-1"
                aria-label={t("sign_out")}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
              >
                {profile?.profilePhoto ? (
                  <img
                    src={profile.profilePhoto}
                    alt={profile.fullName || profile.username || "User"}
                    className={`w-7 h-7 rounded-full object-cover border-2 ${
                      admin ? "border-red-500/50" : "border-white/20"
                    }`}
                  />
                ) : (
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center text-white font-bold text-xs border-2 ${
                      admin
                        ? "bg-gradient-to-br from-red-600 to-red-800 border-red-500/50"
                        : "bg-gradient-to-br from-gray-600 to-gray-700 border-white/20"
                    }`}
                  >
                    {(profile?.fullName || profile?.username || "U").charAt(0).toUpperCase()}
                  </div>
                )}
              </button>
            )}
            <LanguageSelector mobile />
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="text-gray-300 hover:text-white p-2 -mr-2"
              aria-label="Menu"
            >
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                {mobileMenuOpen ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                )}
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Nav Drawer */}
      <div
        className={`md:hidden overflow-hidden transition-all duration-300 ease-in-out ${
          mobileMenuOpen ? "max-h-96 opacity-100" : "max-h-0 opacity-0"
        }`}
      >
        <nav className="px-4 pb-4 pt-2 border-t border-white/10 flex flex-col gap-1">
          <Link
            href="/watch"
            onClick={() => setMobileMenuOpen(false)}
            className="text-gray-300 hover:text-white hover:bg-white/5 transition-all text-sm font-medium px-4 py-3 rounded-lg"
            prefetch={!isGuest}
          >
            {t("nav_home")}
          </Link>
          <Link
            href="/watch#saluran-tv"
            onClick={() => setMobileMenuOpen(false)}
            className="text-gray-300 hover:text-white hover:bg-white/5 transition-all text-sm font-medium px-4 py-3 rounded-lg"
            prefetch={!isGuest}
          >
            {t("nav_saluran_tv")}
          </Link>
          <Link
            href="/radio"
            onClick={() => setMobileMenuOpen(false)}
            className="text-gray-300 hover:text-white hover:bg-white/5 transition-all text-sm font-medium px-4 py-3 rounded-lg"
            prefetch={!isGuest}
          >
            {t("nav_radio")}
          </Link>
          <Link
            href="/watch#saluran-khas"
            onClick={() => setMobileMenuOpen(false)}
            className="text-gray-300 hover:text-white hover:bg-white/5 transition-all text-sm font-medium px-4 py-3 rounded-lg"
            prefetch={!isGuest}
          >
            {t("nav_saluran_khas")}
          </Link>
          <Link
            href="/schedule"
            onClick={() => setMobileMenuOpen(false)}
            className="text-gray-300 hover:text-white hover:bg-white/5 transition-all text-sm font-medium px-4 py-3 rounded-lg"
            prefetch={!isGuest}
          >
            {t("nav_schedule")}
          </Link>
          {authenticated ? (
            <>
              <div className="h-px bg-white/10 my-1" />
              {/* Account identity + logout for normal users and admins */}
              <div className="px-4 py-2">
                <p className="text-white text-sm font-medium truncate">
                  {profile?.fullName || profile?.username || "User"}
                </p>
                <p className="text-gray-400 text-xs truncate">{profile?.username || ""}</p>
              </div>
              {admin && (
                <Link
                  href="/admin"
                  onClick={() => setMobileMenuOpen(false)}
                  className="text-gray-200 hover:text-white transition-all text-sm font-medium px-4 py-2.5 rounded-lg"
                  prefetch={!isGuest}
                >
                  {t("admin_panel")}
                </Link>
              )}
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  setConfirmOpen(true);
                }}
                disabled={loggingOut}
                className="flex items-center gap-3 text-gray-200 hover:text-white hover:bg-white/5 transition-all text-sm font-medium px-4 py-2.5 rounded-lg text-left disabled:opacity-50"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1m0 0h4m4 0l-4 4m4-4l-4-4" />
                </svg>
                {t("sign_out")}
              </button>
            </>
          ) : (
            <Link
              href="/sign-in"
              onClick={() => setMobileMenuOpen(false)}
              className="text-gray-500 hover:text-gray-300 transition-all text-xs font-medium px-4 py-2 rounded-lg"
              prefetch={!isGuest}
            >
              {t("sign_in_button")}
            </Link>
          )}
        </nav>
      </div>

      {/* Logout confirmation dialog */}
      {confirmOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm px-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !loggingOut && setConfirmOpen(false)}
        >
          <div
            className="bg-white/[0.07] backdrop-blur-2xl border border-white/15 rounded-3xl shadow-2xl w-full max-w-sm p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-white text-lg font-semibold">{t("sign_out")}</h3>
            <p className="text-gray-400 text-sm mt-2">{t("logout_confirm_message")}</p>
            <div className="flex gap-3 mt-6">
              <button
                onClick={() => setConfirmOpen(false)}
                disabled={loggingOut}
                className="flex-1 px-4 py-2.5 rounded-xl text-sm font-medium text-gray-200 bg-white/5 hover:bg-white/10 border border-white/10 transition-colors disabled:opacity-50"
              >
                {t("logout_cancel")}
              </button>
              <button
                onClick={performLogout}
                disabled={loggingOut}
                className="flex-1 px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-br from-red-600 to-red-800 hover:from-red-500 hover:to-red-700 transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {loggingOut && (
                  <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                  </svg>
                )}
                {loggingOut ? t("logout_loading") : t("sign_out")}
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
