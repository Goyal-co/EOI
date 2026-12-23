import { prisma } from "@goyal/db";
import { withAuth, apiResponse, apiError, withApiRoute } from "@/lib/api";
import { writeAudit, getIpFromRequest } from "@/lib/services/audit";

export const PATCH = withApiRoute("admin.users.id.patch", async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { error, session } = await withAuth(["ADMIN"]);
  if (error) return error;
  const { id } = await params;

  if (id === session!.user.id) {
    return apiError("Cannot deactivate your own account", 400);
  }

  const user = await prisma.user.findUnique({ where: { id } });
  if (!user || (user.role !== "ADMIN" && user.role !== "CP_MANAGER")) {
    return apiError("Staff user not found", 404);
  }

  const body = await req.json().catch(() => ({}));
  if (body.status !== "ACTIVE" && body.status !== "INACTIVE") {
    return apiError("Status must be ACTIVE or INACTIVE", 400);
  }
  const status = body.status;

  if (status === "INACTIVE" && user.role === "ADMIN") {
    const activeAdmins = await prisma.user.count({ where: { role: "ADMIN", status: "ACTIVE" } });
    if (activeAdmins <= 1) {
      return apiError("At least one active administrator is required", 400);
    }
  }

  const updated = await prisma.user.update({
    where: { id },
    data: { status },
    select: { id: true, name: true, email: true, status: true, role: true },
  });

  await writeAudit({
    actorId: session!.user.id,
    action: status === "ACTIVE" ? "STAFF_ACTIVATED" : "STAFF_DEACTIVATED",
    entityType: "User",
    entityId: updated.id,
    metadata: { email: updated.email, role: updated.role, previousStatus: user.status },
    ipAddress: getIpFromRequest(req),
  });

  return apiResponse(updated);
});
