import { auth } from "@goyal/auth";
import { NextResponse } from "next/server";
import { prisma } from "@goyal/db";
import type { UserRole } from "@goyal/types";
import {
  logApiError,
  logServerDebug,
  logServerError,
  logServerInfo,
  requestPath,
  runWithRequestLog,
} from "@/lib/server-log";

export const PARTNER_PORTAL_ROLES: UserRole[] = ["CHANNEL_PARTNER", "CP_TEAM_MEMBER"];
export const ADMIN_STAFF_ROLES: UserRole[] = ["ADMIN", "CP_MANAGER"];
export const ADMIN_ONLY_ROLES: UserRole[] = ["ADMIN"];

export async function getSession() {
  return auth();
}

export function apiResponse<T>(data: T, status = 200) {
  if (status >= 400) {
    const message =
      data && typeof data === "object" && "error" in data && typeof (data as { error?: unknown }).error === "string"
        ? (data as { error: string }).error
        : `HTTP ${status}`;
    logApiError({ message, status });
  }
  return NextResponse.json(data, { status });
}

export function apiError(
  message: string,
  status = 400,
  code?: string,
  extra?: Record<string, unknown>,
) {
  const cause = extra?.cause;
  const clientExtra = extra ? { ...extra } : undefined;
  if (clientExtra) delete clientExtra.cause;
  logApiError({ message, status, code, extra: clientExtra, cause });
  return NextResponse.json(
    { error: message, ...(code ? { code } : {}), ...(clientExtra || {}) },
    { status },
  );
}

export function withApiRoute<T extends (req: any, ctx?: any) => Promise<Response> | Response>(
  scope: string,
  handler: T,
): T {
  return (async (req: Request, ctx?: unknown) => {
    const path = requestPath(req);
    const method = req.method;
    const quiet =
      scope === "api.health" ||
      scope === "api.health.head" ||
      scope === "health" ||
      scope === "health.head" ||
      path === "/api/health" ||
      path === "/health" ||
      path.startsWith("/api/health?") ||
      path.startsWith("/health?");
    return runWithRequestLog({ scope, method, path }, async () => {
      const started = Date.now();
      if (!quiet) {
        logServerDebug(scope, "request start", { method, path });
      }
      try {
        const res = await handler(req, ctx);
        // Probe traffic — don't spam info logs on every k8s/load-balancer check.
        if (!quiet) {
          logServerInfo(scope, "request complete", {
            method,
            path,
            status: res.status,
            durationMs: Date.now() - started,
          });
        } else if (res.status >= 400) {
          logServerInfo(scope, "request complete", {
            method,
            path,
            status: res.status,
            durationMs: Date.now() - started,
          });
        }
        return res;
      } catch (cause) {
        if (cause instanceof SyntaxError && /JSON/i.test(cause.message)) {
          return NextResponse.json(
            {
              error: "The request could not be read. Refresh the page and try again.",
              code: "INVALID_JSON",
            },
            { status: 400 },
          );
        }
        logServerError(
          scope,
          "Unhandled route error",
          { status: 500, path, method, durationMs: Date.now() - started },
          cause,
        );
        return NextResponse.json(
          {
            error: "The server could not complete this request. Wait a moment and try again. If it keeps failing, contact support with the time of this attempt.",
            code: "INTERNAL_ERROR",
          },
          { status: 500 },
        );
      }
    });
  }) as T;
}

export async function withAuth(roles?: UserRole[]) {
  const session = await getSession();
  if (!session?.user) {
    return {
      error: apiError("Your session expired. Sign in again, then retry this action.", 401),
      session: null,
    };
  }
  const current = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { status: true, role: true },
  });
  if (!current || (current.status !== "ACTIVE" && current.status !== "PENDING")) {
    return {
      error: apiError("This account is inactive. Ask an administrator to reactivate it, then sign in again.", 403),
      session: null,
    };
  }
  session.user.role = current.role as UserRole;
  session.user.status = current.status;

  if (roles && !roles.includes(session.user.role)) {
    return {
      error: apiError("You do not have permission to do this. Ask admin to check your account and project access.", 403),
      session: null,
    };
  }
  return { error: null, session };
}

export async function withPartnerAuth() {
  return withAuth(PARTNER_PORTAL_ROLES);
}

export async function requireApprovedCP(session: {
  user: { role: string; cpId?: string; teamMemberId?: string };
}) {
  if (!PARTNER_PORTAL_ROLES.includes(session.user.role as UserRole) || !session.user.cpId) {
    return apiError("You do not have permission to use the partner portal. Sign in with an approved channel partner account.", 403);
  }
  const cp = await prisma.channelPartner.findUnique({
    where: { id: session.user.cpId },
    select: { status: true },
  });
  if (!cp || cp.status !== "APPROVED") {
    return apiError("This channel partner account is not approved yet. Wait for admin approval, or contact support if you were already approved.", 403);
  }
  if (session.user.role === "CP_TEAM_MEMBER") {
    const member = await prisma.cPTeamMember.findFirst({
      where: {
        id: session.user.teamMemberId,
        cpId: session.user.cpId,
        status: "ACTIVE",
        userId: { not: null },
      },
      select: { id: true },
    });
    if (!member) {
      return apiError("This team member login is inactive. Ask the channel partner owner to reactivate the account, then sign in again.", 403);
    }
  }
  return null;
}

export async function requirePartnerOwner(session: { user: { role: string } }) {
  if (session.user.role !== "CHANNEL_PARTNER") {
    return apiError("Only the channel partner owner can do this. Ask the owner to complete the action, or sign in with the owner account.", 403);
  }
  return null;
}
