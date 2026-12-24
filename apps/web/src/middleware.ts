import { auth } from "@goyal/auth/edge";
import { NextResponse } from "next/server";
import { canAccessRoute, isPublicRoute, getPortalForRole, isPartnerOwnerRoute } from "@goyal/auth/rbac";
import {
  getPortalLoginHrefForHost,
  pickRequestHost,
  portalHrefForHost,
  resolvePortalFromHost,
  rewritePathForPortal,
  crossPortalRedirectUrl,
  redirectUrlForPortal,
  type PortalKind,
} from "@goyal/auth/portals";
import type { UserRole } from "@goyal/types";

function loginForPath(pathname: string, portal: PortalKind | null, host: string): string {
  if (pathname.startsWith("/customer") || portal === "customer") {
    return getPortalLoginHrefForHost("customer", host);
  }
  if (pathname.startsWith("/admin") || pathname === "/login" || portal === "admin") {
    return getPortalLoginHrefForHost("admin", host);
  }
  return getPortalLoginHrefForHost("partner", host);
}

function toUrl(target: string, req: { url: string; headers: Headers }, portal: PortalKind | null, host: string) {
  const rawHost = req.headers.get("host") || host;
  return redirectUrlForPortal({ target, requestUrl: req.url, portal, hostHeader: rawHost });
}

export default auth((req) => {
  const { pathname: rawPath, search } = req.nextUrl;
  const isLoggedIn = !!req.auth;
  const role = req.auth?.user?.role as UserRole | undefined;
  const host = pickRequestHost({
    host: req.headers.get("host"),
    forwardedHost: req.headers.get("x-forwarded-host"),
    urlHost: req.nextUrl.hostname,
  });
  const rawHost = req.headers.get("host") || host;
  const portal = resolvePortalFromHost(host);
  const pathname = portal ? rewritePathForPortal(rawPath, portal) : rawPath;

  // `/login` is the admin page route. On customer/partner hosts, send users to
  // the real portal login URL (do not rewrite onto app/login).
  if (!isLoggedIn && portal && portal !== "admin" && (rawPath === "/login" || rawPath === "/login/")) {
    const dest = toUrl(getPortalLoginHrefForHost(portal, host), req, portal, host);
    if (search) dest.search = search;
    return NextResponse.redirect(dest);
  }

  const crossPortal = crossPortalRedirectUrl({
    pathname: rawPath.startsWith("/customer") || rawPath.startsWith("/partner") || rawPath.startsWith("/admin")
      ? rawPath
      : pathname,
    hostHeader: host,
    role: isLoggedIn ? role : null,
  });
  if (crossPortal) {
    const dest = toUrl(crossPortal, req, portal, host);
    if (search) dest.search = search;
    return NextResponse.redirect(dest);
  }

  const finish = (res: NextResponse) => {
    const redirected = Boolean(res.headers.get("location"));
    if (redirected) return res;
    const requestHeaders = new Headers(req.headers);
    requestHeaders.set("x-eoi-path", rawPath);
    if (portal && pathname !== rawPath && res.status < 400) {
      const rewriteUrl = req.nextUrl.clone();
      rewriteUrl.pathname = pathname;
      return NextResponse.rewrite(rewriteUrl, { request: { headers: requestHeaders } });
    }
    return NextResponse.next({ request: { headers: requestHeaders } });
  };

  if (rawPath === "/" || pathname === "/") {
    if (isLoggedIn && role) {
      return NextResponse.redirect(toUrl(getPortalForRole(role, host), req, portal, host));
    }
    // Always use the host's portal login (customer → /customer/login, etc.)
    const loginHref = portal
      ? getPortalLoginHrefForHost(portal, host)
      : loginForPath("/partner", null, host);
    return NextResponse.redirect(toUrl(loginHref, req, portal, host));
  }

  if (isPublicRoute(pathname) || isPublicRoute(rawPath)) {
    if (isLoggedIn && role && req.auth?.user?.status !== "INACTIVE") {
      const loginPath = pathname === "/login" || rawPath === "/login" ? "/login" : pathname;
      const samePortalLogin =
        (loginPath === "/login" && (role === "ADMIN" || role === "CP_MANAGER"))
        || (loginPath === "/partner/login" && (role === "CHANNEL_PARTNER" || role === "CP_TEAM_MEMBER"))
        || (loginPath === "/customer/login" && role === "CUSTOMER");
      // A different role's session must not swallow another portal's login.
      // Confirmation emails open /customer/login, and a partner already signed
      // in on this origin would otherwise be sent back to the partner portal.
      if (samePortalLogin) {
        return NextResponse.redirect(toUrl(getPortalForRole(role, host), req, portal, host));
      }
    }
    return finish(NextResponse.next());
  }

  if (!isLoggedIn) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Your session expired. Sign in again, then retry this action." }, { status: 401 });
    }
    const dest = toUrl(loginForPath(pathname, portal, host), req, portal, host);
    if (search) dest.search = search;
    return NextResponse.redirect(dest);
  }

  if (req.auth?.user?.status === "INACTIVE") {
    const dest = toUrl(loginForPath(pathname, portal, host), req, portal, host);
    dest.searchParams.set("error", "Inactive");
    return NextResponse.redirect(dest);
  }

  if (role && !canAccessRoute(role, pathname)) {
    return NextResponse.redirect(toUrl(getPortalForRole(role, host), req, portal, host));
  }

  if (role === "CP_TEAM_MEMBER" && isPartnerOwnerRoute(pathname)) {
    return NextResponse.redirect(toUrl(getPortalForRole(role, host), req, portal, host));
  }

  const cpStatus = req.auth?.user?.cpStatus;
  if (
    (role === "CHANNEL_PARTNER" || role === "CP_TEAM_MEMBER")
    && cpStatus
    && cpStatus !== "APPROVED"
    && pathname.startsWith("/partner")
    && !pathname.startsWith("/partner/login")
    && !pathname.startsWith("/partner/register")
    && !pathname.startsWith("/partner/pending-approval")
    && !pathname.startsWith("/partner/forgot-password")
  ) {
    const url = toUrl(
      portalHrefForHost("partner", "/partner/pending-approval", host),
      req,
      portal,
      host,
    );
    if (cpStatus === "BLOCKED") url.searchParams.set("status", "blocked");
    if (req.auth?.user?.email) url.searchParams.set("email", req.auth.user.email);
    return NextResponse.redirect(url);
  }

  return finish(NextResponse.next());
});

export const config = {
  matcher: [
    "/((?!_next/|favicon.ico|images/|api/|health(?:/|$)|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|json|webmanifest)$).*)",
  ],
};
