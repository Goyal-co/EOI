import { prisma } from "@goyal/db";
import { withAuth, apiResponse, apiError, withApiRoute, ADMIN_STAFF_ROLES } from "@/lib/api";
import { writeAudit, getIpFromRequest } from "@/lib/services/audit";

export const GET = withApiRoute("admin.account.get", async () => {
  const { error, session } = await withAuth(ADMIN_STAFF_ROLES);
  if (error) return error;

  const user = await prisma.user.findUnique({
    where: { id: session!.user.id },
    select: { id: true, name: true, email: true, role: true, status: true },
  });
  if (!user) return apiError("Account not found", 404);
  return apiResponse(user);
});

export const PATCH = withApiRoute("admin.account.patch", async (req: Request) => {
  const { error, session } = await withAuth(ADMIN_STAFF_ROLES);
  if (error) return error;

  const body = await req.json().catch(() => ({}));
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 2) return apiError("Name must be at least 2 characters");
  if (name.length > 120) return apiError("Name must be 120 characters or fewer");

  const user = await prisma.user.update({
    where: { id: session!.user.id },
    data: { name },
    select: { id: true, name: true, email: true, role: true, status: true },
  });

  await writeAudit({
    actorId: user.id,
    action: "ACCOUNT_NAME_UPDATED",
    entityType: "User",
    entityId: user.id,
    metadata: { name: user.name },
    ipAddress: getIpFromRequest(req),
  });

  return apiResponse(user);
});
