import { prisma } from "@goyal/db";
import { withAuth, apiResponse, withApiRoute, ADMIN_STAFF_ROLES } from "@/lib/api";

export const GET = withApiRoute("admin.support.assignees", async () => {
  const { error } = await withAuth(ADMIN_STAFF_ROLES);
  if (error) return error;

  const admins = await prisma.user.findMany({
    where: { role: { in: ["ADMIN", "CP_MANAGER"] }, status: "ACTIVE" },
    select: { id: true, name: true, email: true },
    orderBy: { name: "asc" },
  });

  return apiResponse(admins);
});
