"use client";

import { useEffect } from "react";
import { signOut, useSession } from "next-auth/react";
import type { UserRole } from "@goyal/types";

const LOGIN_FOR_ROLE: Record<UserRole, string> = {
  ADMIN: "/login",
  CP_MANAGER: "/login",
  CHANNEL_PARTNER: "/partner/login",
  CP_TEAM_MEMBER: "/partner/login",
  CUSTOMER: "/customer/login",
};

/** Keep each dashboard on its own role. Unauthenticated users go to that portal's login. */
export function useRequireRole(role: UserRole | UserRole[]) {
  const { data: session, status } = useSession();
  const actual = session?.user?.role;
  const inactive = !!session?.user?.status && session.user.status !== "ACTIVE" && session.user.status !== "PENDING";
  const allowedRoles = Array.isArray(role) ? role : [role];
  const roleKey = allowedRoles.join(",");
  const allowed = status === "authenticated" && !!actual && !inactive && allowedRoles.includes(actual);
  const loginHref = LOGIN_FOR_ROLE[allowedRoles[0]] || "/login";

  useEffect(() => {
    const roles = roleKey.split(",") as UserRole[];
    if (status === "loading") return;
    if (status === "unauthenticated") {
      window.location.replace(loginHref);
      return;
    }
    if (inactive) {
      void signOut({ callbackUrl: loginHref });
      return;
    }
    if (!actual || roles.includes(actual)) return;
    void signOut({ callbackUrl: LOGIN_FOR_ROLE[actual] || "/login" });
  }, [actual, inactive, roleKey, loginHref, status]);

  return { allowed, status };
}
