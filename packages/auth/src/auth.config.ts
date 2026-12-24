import type { NextAuthConfig } from "next-auth";
import type { UserRole } from "@goyal/types";

const cookieDomain =
  process.env.VERCEL_ENV === "preview"
    ? undefined
    : process.env.AUTH_COOKIE_DOMAIN?.trim() || undefined;

const appUrl = process.env.NEXTAUTH_URL || process.env.APP_URL || process.env.PUBLIC_URL || "";
const secureCookies =
  process.env.AUTH_COOKIE_SECURE === "true"
  || (process.env.AUTH_COOKIE_SECURE !== "false" && appUrl.startsWith("https://"));

/** Edge-safe NextAuth config (no Prisma, bcrypt, or providers). Used by middleware only. */
export const authConfig = {
  pages: {
    signIn: "/login",
    error: "/auth/error",
  },
  session: { strategy: "jwt", maxAge: 24 * 60 * 60 },
  trustHost: true,
  cookies: {
    sessionToken: {
      options: {
        httpOnly: true,
        sameSite: "lax" as const,
        path: "/",
        secure: secureCookies,
        ...(cookieDomain ? { domain: cookieDomain } : {}),
      },
    },
  },
  providers: [],
  callbacks: {
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.role = token.role as UserRole;
        session.user.status = token.status as string;
        session.user.cpId = token.cpId as string | undefined;
        session.user.cpStatus = token.cpStatus as string | undefined;
        session.user.customerId = token.customerId as string | undefined;
        session.user.teamMemberId = token.teamMemberId as string | undefined;
        session.user.jobRole = token.jobRole as "SALES_EXECUTIVE" | "TEAM_LEADER" | null | undefined;
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
