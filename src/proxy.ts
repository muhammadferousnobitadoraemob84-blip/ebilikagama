import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { jwtVerify } from "jose";

// Edge-runtime JWT key. Required — no insecure fallback. A public default
// secret would let anyone forge an admin session, so this fails CLOSED if the
// environment variable is missing or too short.
const JWT_SECRET_RAW = process.env.JWT_SECRET;
if (!JWT_SECRET_RAW || JWT_SECRET_RAW.length < 16) {
  throw new Error(
    "JWT_SECRET environment variable is required (minimum 16 characters)."
  );
}
const JWT_SECRET = new TextEncoder().encode(JWT_SECRET_RAW);

/** Edge-safe session verify: returns the role when the JWT is valid. */
async function getEdgeSessionRole(
  token: string | undefined
): Promise<string | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, JWT_SECRET);
    return typeof payload.role === "string" ? payload.role : null;
  } catch {
    return null;
  }
}

// ─── Edge Proxy (Next.js 16): Geoblocking + Authentication Gate ──────
//
// Request pipeline:
//   1. Static/exempt paths pass through.
//   2. GEO-BLOCK: Malaysia-only access (Vercel geo header). Exemptions:
//      /admin, /api, /blocked, static assets. No geo data → allow.
//   3. AUTH GATE: unauthenticated visitors are redirected to /sign-in for
//      every page except the public allowlist. Authenticated users pass
//      through; role authorization (admin vs user) is enforced server-side
//      in each API route via getSession() — never in the browser.
// ─────────────────────────────────────────────────────────────────────

// Publicly reachable paths without a session
const PUBLIC_PATHS = [
  "/", // public landing page (front door) — the gated portal lives at /watch
  "/sign-in",
  "/admin/login",
  "/blocked",
  "/api/users", // role-checked inside the route (admins only)
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/me",
  "/api/auth/admin-profile",
  "/api/auth/account",
  "/api/auth/profile-photo",
  "/api/health",
  "/api/keepalive",
  "/api/cron/keep-alive",
  "/api/images",
  "/api/subscribe",
  "/api/settings",
  "/api/channels",
  "/api/replays",
  // API routes below enforce the admin session INSIDE the route and must
  // always answer with JSON (401/403). Redirecting them to /sign-in made
  // the browser fetch follow the 307 into an HTML page, which the admin
  // forms then fed to response.json() ("JSON.parse: unexpected character").
  "/api/google-drive/validate",
  "/api/upload/thumbnail",
  "/api/replays/thumbnails/status",
  "/api/radios",
  "/api/programs",
  "/api/quran-audio/public",
  "/api/quran-audio/stream",
  "/api/virtual-radio/time", // clock sync — must work for any radio visitor
  "/api/virtual-radio/now-playing", // homepage widget — names + math only, no credentials
  "/api/virtual-radio/prayer-times/today", // homepage prayer card — times only, no credentials
  "/googled0b90fb256fe22ac.html", // Google Search Console verification (must be public)
  "/api/setup",
  "/manifest.json",
  "/icon-192.png",
  "/icon-512.png",
  "/favicon.ico",
  "/robots.txt",
  "/sitemap.xml",
];

// Geo-block exemptions (checked before the auth gate; admin has its own auth)
const GEO_EXEMPT_PREFIXES = [
  "/", // public landing is reachable worldwide; the portal (/watch) stays MY-only
  "/admin",
  "/api",
  "/blocked",
  "/sign-in",
  "/_next",
  "/favicon",
  "/images",
];

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;

  // ── Static-ish assets: never blocked ────────────────────────────────
  if (
    path.startsWith("/_next") ||
    /\.(png|jpg|jpeg|svg|ico|webp|txt|xml|json|woff2?|css|js)$/.test(path)
  ) {
    return NextResponse.next();
  }

  // ── 1. GEO-BLOCK (Malaysia only) ────────────────────────────────────
  const isGeoExempt = GEO_EXEMPT_PREFIXES.some(
    (p) => path === p || path.startsWith(p + "/")
  );
  if (!isGeoExempt) {
    const country =
      request.headers.get("x-vercel-ip-country") ||
      request.headers.get("cf-ipcountry") ||
      undefined;

    // No geo data → allow (prevents locking out users on infra failures)
    if (country && country.toUpperCase() !== "MY") {
      const blockedUrl = request.nextUrl.clone();
      blockedUrl.pathname = "/blocked";
      return NextResponse.redirect(blockedUrl);
    }
  }

  // ── 2. AUTH GATE ────────────────────────────────────────────────────
  const isPublic = PUBLIC_PATHS.some(
    (a) => path === a || path.startsWith(a + "/")
  );

  const token = request.cookies.get("admin-token")?.value;
  const role = await getEdgeSessionRole(token);

  // ── /admin pages: full server-side role authorization ───────────────
  // A normal (non-admin) session must be denied here, before any admin
  // page content is rendered — not just hidden in the browser.
  const isAdminPage =
    (path === "/admin" || path.startsWith("/admin/")) &&
    path !== "/admin/login";
  if (isAdminPage) {
    if (!role) {
      // Admin pages have their own branded entrance — send unauthenticated
      // visitors there rather than to the public sign-in page.
      const loginUrl = new URL("/admin/login", request.url);
      loginUrl.searchParams.set("redirect", path);
      return NextResponse.redirect(loginUrl);
    }
    if (role !== "admin" && role !== "owner") {
      // Authenticated normal user: no admin access, send to the TV portal.
      return NextResponse.redirect(new URL("/watch?denied=admin", request.url));
    }
    return NextResponse.next();
  }

  if (token) {
    // Session present: role authorization happens server-side per route.
    return NextResponse.next();
  }

  if (!isPublic) {
    const loginUrl = new URL("/sign-in", request.url);
    loginUrl.searchParams.set("redirect", path);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // Match all paths except static files and Next.js internals
    "/((?!_next/static|_next/image|favicon\\.ico).*)",
  ],
};
