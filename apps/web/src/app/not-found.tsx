import { redirect } from "next/navigation";
import { headers } from "next/headers";
import {
  getLoginHrefForRequestHost,
  getPortalLoginHrefForHost,
  isPathRoutingHost,
  pickRequestHost,
  resolvePortalFromHost,
} from "@goyal/auth/portals";

export const dynamic = "force-dynamic";

/** Unknown routes send users to that host's portal login. */
export default async function NotFound() {
  const headerStore = await headers();
  const rawHost = headerStore.get("host") || headerStore.get("x-forwarded-host") || "";
  const host = pickRequestHost({
    host: headerStore.get("host"),
    forwardedHost: headerStore.get("x-forwarded-host"),
  });
  if (isPathRoutingHost(rawHost) || !resolvePortalFromHost(host)) {
    const invoked = headerStore.get("x-eoi-path") || headerStore.get("x-invoke-path") || headerStore.get("next-url") || headerStore.get("x-matched-path") || "";
    const path = invoked.startsWith("http") ? new URL(invoked).pathname : invoked;
    if (path.startsWith("/admin") || path === "/login") redirect(getPortalLoginHrefForHost("admin", rawHost));
    if (path.startsWith("/customer")) redirect(getPortalLoginHrefForHost("customer", rawHost));
    redirect(getPortalLoginHrefForHost("partner", rawHost));
  }
  redirect(getLoginHrefForRequestHost(host));
}
