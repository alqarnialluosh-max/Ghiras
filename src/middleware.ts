import { NextResponse, type NextRequest } from "next/server";

const PROTECTED = ["/parent", "/teacher", "/admin", "/center"];

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  // One public address: pages opened on any other host (e.g. the Railway URL) move to CANONICAL_HOST.
  // API routes are left alone so webhooks (Salla) keep working on whatever URL they were registered with.
  const canonical = process.env.CANONICAL_HOST;
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(":")[0].toLowerCase();
  if (canonical && host && host !== canonical && !host.startsWith("localhost") && !pathname.startsWith("/api/")) {
    return NextResponse.redirect(`https://${canonical}${pathname}${search}`, 308);
  }
  const isProd = process.env.NODE_ENV === "production";
  const cookieName = isProd ? "__Host-ghiras" : "ghiras";

  // Cheap gate: no session cookie → login. Real verification happens server-side on every page/action.
  if (PROTECTED.some((p) => pathname === p || pathname.startsWith(p + "/")) && !req.cookies.get(cookieName)) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }

  const nonce = btoa(crypto.randomUUID());
  const csp = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isProd ? "" : " 'unsafe-eval'"}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob:`,
    `font-src 'self' data:`,
    `connect-src 'self'${isProd ? "" : " ws:"}`,
    `frame-ancestors 'none'`,
    `form-action 'self'`,
    `base-uri 'self'`,
    `object-src 'none'`,
    isProd ? `upgrade-insecure-requests` : ``,
  ].filter(Boolean).join("; ");

  const reqHeaders = new Headers(req.headers);
  reqHeaders.set("x-nonce", nonce);
  reqHeaders.set("x-path", pathname);
  reqHeaders.set("x-method", req.method);           // lets server pages know where they are (the policy acknowledgement gate)
  reqHeaders.set("Content-Security-Policy", csp);

  const res = NextResponse.next({ request: { headers: reqHeaders } });
  res.headers.set("Content-Security-Policy", csp);
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  // Location and camera for our own pages only (centre check-in and QR scanning). Set site-wide because Next's
  // client-side navigation keeps the policy of the first page loaded (e.g. /login → /center). No third-party frames.
  res.headers.set("Permissions-Policy", "camera=(self), microphone=(), geolocation=(self), payment=()");
  res.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  if (isProd) res.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  if (PROTECTED.some((p) => pathname.startsWith(p))) res.headers.set("Cache-Control", "private, no-store");

  // Keep the session cookie alive while the user keeps coming back (at most once a day).
  // The real limit is the session's expiry in the database (30 days of inactivity; 3 for the owner).
  const token = req.cookies.get(cookieName)?.value;
  if (token && !req.cookies.get("ghiras_seen")) {
    const base = { httpOnly: true, secure: isProd, sameSite: "lax" as const, path: "/" };
    res.cookies.set(cookieName, token, { ...base, maxAge: 30 * 86400 });
    res.cookies.set("ghiras_seen", "1", { ...base, maxAge: 86400 });
  }
  return res;
}

export const config = {
  // Webhooks get no CSP/redirect handling; static assets skipped.
  matcher: ["/((?!api/webhooks|api/health|api/cron|_next/static|_next/image|icon.png|apple-icon.png|logo.png|brand/|robots.txt).*)"],
};
