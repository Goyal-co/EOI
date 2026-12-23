export type PortalKind = "partner" | "customer" | "admin";

const PORTAL_DNS_LABEL: Record<PortalKind, string> = {
  partner: "leads",
  customer: "customer",
  admin: "admin",
};

function trimOrigin(raw?: string | null): string | null {
  if (!raw?.trim()) return null;
  try {
    return new URL(raw.trim()).origin;
  } catch {
    return null;
  }
}

function hostnameOf(origin: string | null): string | null {
  if (!origin) return null;
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isLocalHostName(host: string | null | undefined): boolean {
  if (!host) return true;
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
}

function publicOrigin(raw?: string | null): string | null {
  const origin = trimOrigin(raw);
  if (!origin) return null;
  if (process.env.NODE_ENV === "production" && isLocalHostName(hostnameOf(origin))) return null;
  return origin;
}

function normalizeHost(hostHeader: string | null | undefined): string | null {
  if (!hostHeader) return null;
  const first = hostHeader.split(",")[0].trim().toLowerCase();
  if (first.startsWith("[") && first.includes("]")) {
    return first.slice(1, first.indexOf("]"));
  }
  return first.split(":")[0] || null;
}

function isIpHost(host: string): boolean {
  if (host === "::1") return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  return false;
}

function configuredRootDomain(): string | null {
  const root = (process.env.NEXT_PUBLIC_ROOT_DOMAIN || process.env.ROOT_DOMAIN)
    ?.replace(/^\./, "")
    .toLowerCase()
    .trim();
  if (!root || root === "localhost" || root.endsWith(".localhost")) return null;
  return root;
}

function splitSubdomain(host: string): { sub: string; root: string } | null {
  const parts = host.split(".").filter(Boolean);
  if (parts.length < 3) return null;
  return { sub: parts[0], root: parts.slice(1).join(".") };
}

function portalFromSubLabel(sub: string, allowAliases: boolean): PortalKind | null {
  if (sub === "leads" || sub === "partner") return "partner";
  if (sub === "customer") return "customer";
  if (sub === "admin") return "admin";
  if (!allowAliases) return null;
  if (sub === "cp") return "partner";
  if (sub === "eoi" || sub === "clients") return "customer";
  if (sub === "ops") return "admin";
  return null;
}

export function isPathRoutingHost(hostHeader: string | null | undefined): boolean {
  const host = normalizeHost(hostHeader);
  if (!host) return true;
  if (host === "localhost" || host === "127.0.0.1") return true;
  if (isIpHost(host)) return true;
  if (host.endsWith(".vercel.app") || host === "vercel.app") return true;
  return false;
}

function publicScheme(): string {
  const from =
    publicOrigin(process.env.APP_URL)
    || publicOrigin(process.env.PUBLIC_URL)
    || publicOrigin(process.env.NEXTAUTH_URL)
    || publicOrigin(process.env.NEXT_PUBLIC_APP_URL)
    || publicOrigin(process.env.PARTNER_URL)
    || publicOrigin(process.env.NEXT_PUBLIC_PARTNER_URL)
    || publicOrigin(process.env.CUSTOMER_URL)
    || publicOrigin(process.env.ADMIN_URL);
  if (from) return new URL(from).protocol.replace(":", "");
  return process.env.NODE_ENV === "production" ? "https" : "http";
}

/** Partner is the primary EOI app; APP_URL remains the partner origin. */
export function getPortalOrigins() {
  const app =
    publicOrigin(process.env.APP_URL)
    || publicOrigin(process.env.PUBLIC_URL)
    || publicOrigin(process.env.NEXTAUTH_URL)
    || publicOrigin(process.env.NEXT_PUBLIC_APP_URL);
  const root = configuredRootDomain();
  const scheme = publicScheme();
  const derived = (kind: PortalKind) => (root ? `${scheme}://${PORTAL_DNS_LABEL[kind]}.${root}` : null);
  return {
    partner: publicOrigin(process.env.PARTNER_URL) || publicOrigin(process.env.NEXT_PUBLIC_PARTNER_URL) || app,
    customer:
      publicOrigin(process.env.CUSTOMER_URL)
      || publicOrigin(process.env.NEXT_PUBLIC_CUSTOMER_URL)
      || derived("customer"),
    admin:
      publicOrigin(process.env.ADMIN_URL)
      || publicOrigin(process.env.NEXT_PUBLIC_ADMIN_URL)
      || derived("admin"),
  };
}

export function getPortalOrigin(kind: PortalKind): string | null {
  return getPortalOrigins()[kind];
}

export function getPortalHomePath(kind: PortalKind): string {
  return kind === "admin" ? "/admin" : `/${kind}`;
}

export function getPortalLoginPath(kind: PortalKind): string {
  if (kind === "admin") return "/login";
  if (kind === "customer") return "/customer/login";
  return "/partner/login";
}

/**
 * Map request Host to a portal. Unmatched hosts (localhost, IPs, *.vercel.app,
 * a single VM hostname) stay on path-based routing so URLs can change per env.
 */
export function resolvePortalFromHost(hostHeader: string | null | undefined): PortalKind | null {
  if (isPathRoutingHost(hostHeader)) return null;
  const host = normalizeHost(hostHeader);
  if (!host) return null;

  const origins = getPortalOrigins();
  if (origins.partner && host === hostnameOf(origins.partner)) return "partner";
  if (origins.customer && host === hostnameOf(origins.customer)) return "customer";
  if (origins.admin && host === hostnameOf(origins.admin)) return "admin";

  const root = configuredRootDomain();
  if (root && (host === root || host.endsWith(`.${root}`))) {
    const sub = host === root ? "" : host.slice(0, -(root.length + 1));
    if (!sub) return "partner";
    return portalFromSubLabel(sub, true);
  }

  const split = splitSubdomain(host);
  if (split) return portalFromSubLabel(split.sub, false);

  return null;
}

/**
 * Prefer a Host that maps to a portal subdomain.
 * Behind nginx, `Host` may be the public host while `x-forwarded-host` is
 * wrongly copied from the partner URL (which sent admin traffic to leads).
 */
export function pickRequestHost(args: {
  host?: string | null;
  forwardedHost?: string | null;
  urlHost?: string | null;
}): string {
  const candidates = [args.host, args.forwardedHost, args.urlHost]
    .map((value) => normalizeHost(value))
    .filter((value): value is string => Boolean(value));

  for (const candidate of candidates) {
    if (resolvePortalFromHost(candidate)) return candidate;
  }
  return candidates[0] || args.host || args.forwardedHost || args.urlHost || "";
}

function siblingOrigin(kind: PortalKind, hostHeader?: string | null): string | null {
  const host = normalizeHost(hostHeader);
  if (!host || isPathRoutingHost(hostHeader)) return null;
  const root = configuredRootDomain();
  const split = splitSubdomain(host);
  const derivedRoot = root && (host === root || host.endsWith(`.${root}`)) ? root : split?.root;
  if (!derivedRoot) return null;
  return `${publicScheme()}://${PORTAL_DNS_LABEL[kind]}.${derivedRoot}`;
}

export function originForPortal(kind: PortalKind, hostHeader?: string | null): string | null {
  return getPortalOrigin(kind) || siblingOrigin(kind, hostHeader);
}

const SHARED_PREFIXES = ["/api", "/confirm", "/invite", "/auth", "/health"];

function hasPrefix(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isDedicatedPortalOrigin(kind: PortalKind, origin: string): boolean {
  const host = hostnameOf(origin);
  if (!host) return false;
  const label = PORTAL_DNS_LABEL[kind];
  return host === label || host.startsWith(`${label}.`);
}

/**
 * Keep full app paths on every host.
 * `/login` is the admin login page only; customer/partner must stay
 * `/customer/login` and `/partner/login` (stripping caused 404s when rewrites missed).
 * Admin home may still be shortened to `/` on the admin host.
 */
export function publicPathForPortal(kind: PortalKind, path: string, destOrigin: string | null): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  if (kind !== "admin" || !destOrigin || !isDedicatedPortalOrigin(kind, destOrigin)) {
    return normalized;
  }
  if (normalized === "/admin") return "/";
  if (normalized.startsWith("/admin/")) return normalized.slice("/admin".length) || "/";
  return normalized;
}

export function isSharedPortalPath(pathname: string): boolean {
  return SHARED_PREFIXES.some((p) => hasPrefix(pathname, p));
}

function portalKindFromPath(pathname: string): PortalKind | null {
  if (hasPrefix(pathname, "/customer")) return "customer";
  if (hasPrefix(pathname, "/partner")) return "partner";
  if (hasPrefix(pathname, "/admin")) return "admin";
  return null;
}

/**
 * Absolute URL when this host is the wrong portal (e.g. customer UI on leads.*).
 * Confirm/invite links always belong on the customer origin.
 */
export function crossPortalRedirectUrl(args: {
  pathname: string;
  hostHeader: string | null | undefined;
  role?: "ADMIN" | "CP_MANAGER" | "CHANNEL_PARTNER" | "CP_TEAM_MEMBER" | "CUSTOMER" | null;
}): string | null {
  const { pathname, hostHeader, role } = args;
  if (isPathRoutingHost(hostHeader)) return null;
  const portal = resolvePortalFromHost(hostHeader);
  if (!portal) return null;

  if ((hasPrefix(pathname, "/confirm") || hasPrefix(pathname, "/invite")) && portal !== "customer") {
    const origin = originForPortal("customer", hostHeader);
    if (origin) return `${origin}${pathname}`;
  }

  if (isSharedPortalPath(pathname)) return null;

  const pathKind = portalKindFromPath(pathname);
  if (pathKind && pathKind !== portal) {
    const origin = originForPortal(pathKind, hostHeader);
    if (!origin) return null;
    return `${origin}${publicPathForPortal(pathKind, pathname, origin)}`;
  }

  if (role) {
    const expected = portalKindForRole(role);
    if (expected !== portal) {
      const origin = originForPortal(expected, hostHeader);
      if (!origin) return null;
      return `${origin}${publicPathForPortal(expected, getPortalHomePath(expected), origin)}`;
    }
  }
  return null;
}

/** Internal App Router path for a host-scoped request. */
export function rewritePathForPortal(pathname: string, portal: PortalKind): string {
  if (SHARED_PREFIXES.some((p) => hasPrefix(pathname, p))) return pathname;
  if (hasPrefix(pathname, "/partner") || hasPrefix(pathname, "/customer") || hasPrefix(pathname, "/admin")) {
    return pathname;
  }
  if (pathname === "/login") return getPortalLoginPath(portal);
  if (pathname === "/") return getPortalHomePath(portal);
  return `${getPortalHomePath(portal)}${pathname}`;
}

export function portalHref(kind: PortalKind, path: string): string {
  const origin = getPortalOrigin(kind);
  const normalized = publicPathForPortal(kind, path, origin);
  return origin ? `${origin}${normalized}` : normalized;
}

/**
 * Absolute when crossing portals. Same-portal links keep full app paths
 * (`/customer/login`, `/partner/login`) except admin home → `/`.
 */
export function portalHrefForHost(kind: PortalKind, path: string, hostHeader?: string | null): string {
  const current = resolvePortalFromHost(hostHeader);
  const origin = originForPortal(kind, hostHeader);
  const normalized = publicPathForPortal(kind, path, origin);

  if (current && current !== kind) {
    return origin ? `${origin}${normalized}` : normalized;
  }
  if (current === kind) {
    return normalized;
  }
  return path.startsWith("/") ? path : `/${path}`;
}

/** Login URL for whatever portal this Host maps to (defaults to partner). */
export function getLoginHrefForRequestHost(hostHeader?: string | null): string {
  const portal = resolvePortalFromHost(hostHeader) ?? "partner";
  const origin = originForPortal(portal, hostHeader);
  const path = publicPathForPortal(portal, getPortalLoginPath(portal), origin);
  return origin ? `${origin}${path}` : getPortalLoginHrefForHost(portal, hostHeader);
}

/**
 * Build a redirect URL that stays on the resolved portal origin.
 * Never use a poisoned `x-forwarded-host` / NEXTAUTH_URL base (often leads.*).
 */
export function redirectUrlForPortal(args: {
  target: string;
  requestUrl: string;
  portal: PortalKind | null;
  hostHeader?: string | null;
}): URL {
  const { target, requestUrl, portal, hostHeader } = args;
  const request = new URL(requestUrl);
  const host = (hostHeader || request.host || "").split(",")[0].trim();
  const pathRouted = Boolean(host) && (isPathRoutingHost(host) || !resolvePortalFromHost(host));
  const sameHost = pathRouted ? `${request.protocol}//${host}` : requestUrl;
  if (/^https?:\/\//i.test(target)) {
    const absolute = new URL(target);
    if (pathRouted) {
      return new URL(`${absolute.pathname}${absolute.search}${absolute.hash}`, sameHost);
    }
    return absolute;
  }
  if (portal) {
    const origin = originForPortal(portal, hostHeader);
    if (origin) return new URL(target.startsWith("/") ? target : `/${target}`, origin);
  }
  return new URL(target, sameHost);
}

export function getPortalHomeHref(kind: PortalKind): string {
  return portalHref(kind, getPortalHomePath(kind));
}

export function getPortalLoginHref(kind: PortalKind): string {
  return portalHref(kind, getPortalLoginPath(kind));
}

/**
 * Relative path on the same portal / localhost / Vercel preview / single VM host.
 * Absolute URL only when sending the user to a different subdomain.
 */
export function getPortalHomeHrefForHost(kind: PortalKind, hostHeader?: string | null): string {
  return portalHrefForHost(kind, getPortalHomePath(kind), hostHeader);
}

export function getPortalLoginHrefForHost(kind: PortalKind, hostHeader?: string | null): string {
  return portalHrefForHost(kind, getPortalLoginPath(kind), hostHeader);
}

export function portalKindForRole(role: "ADMIN" | "CP_MANAGER" | "CHANNEL_PARTNER" | "CP_TEAM_MEMBER" | "CUSTOMER"): PortalKind {
  if (role === "ADMIN" || role === "CP_MANAGER") return "admin";
  if (role === "CUSTOMER") return "customer";
  return "partner";
}
