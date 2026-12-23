import { prisma } from "@goyal/db";
import { withAuth, apiResponse, withApiRoute, ADMIN_STAFF_ROLES } from "@/lib/api";

export const GET = withApiRoute("admin.audit.get", async (req: Request) => {
  const { error } = await withAuth(ADMIN_STAFF_ROLES);
  if (error) return error;

  const { searchParams } = new URL(req.url);
  const parsedLimit = parseInt(searchParams.get("limit") || "50", 10);
  const parsedOffset = parseInt(searchParams.get("offset") || "0", 10);
  const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 100) : 50;
  const offset = Number.isFinite(parsedOffset) ? Math.max(parsedOffset, 0) : 0;
  const q = searchParams.get("q")?.trim() || "";
  const action = searchParams.get("action")?.trim() || "";

  const where = {
    ...(action ? { action } : {}),
    ...(q
      ? {
          OR: [
            { action: { contains: q, mode: "insensitive" as const } },
            { entityType: { contains: q, mode: "insensitive" as const } },
            { entityId: { contains: q, mode: "insensitive" as const } },
            { actor: { name: { contains: q, mode: "insensitive" as const } } },
            { actor: { email: { contains: q, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  };

  const [logs, total, actionRows] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      include: { actor: { select: { name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      distinct: ["action"],
      select: { action: true },
      orderBy: { action: "asc" },
    }),
  ]);

  return apiResponse({
    logs: logs.map((l) => ({
      id: l.id,
      action: l.action,
      entityType: l.entityType,
      entityId: l.entityId,
      actorName: l.actor?.name || l.actor?.email || "System",
      ipAddress: l.ipAddress,
      metadata: l.metadata,
      createdAt: l.createdAt,
    })),
    total,
    actions: actionRows.map((row) => row.action),
  });
});
