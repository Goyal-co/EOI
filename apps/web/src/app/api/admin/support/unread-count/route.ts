import { prisma } from "@goyal/db";
import { withAuth, apiResponse, withApiRoute, ADMIN_STAFF_ROLES } from "@/lib/api";

export const GET = withApiRoute("admin.support.unread-count", async () => {
  const { error } = await withAuth(ADMIN_STAFF_ROLES);
  if (error) return error;

  const [liveTickets, unassigned, unreadMessages] = await Promise.all([
    prisma.supportTicket.count({
      where: { status: { in: ["OPEN", "IN_PROGRESS"] } },
    }),
    prisma.supportTicket.count({
      where: { status: { in: ["OPEN", "IN_PROGRESS"] }, assignedAdminId: null },
    }),
    prisma.supportMessage.count({
      where: {
        readByAdminAt: null,
        ticket: { status: { in: ["OPEN", "IN_PROGRESS"] } },
        sender: { role: { in: ["CHANNEL_PARTNER", "CP_TEAM_MEMBER"] } },
      },
    }),
  ]);

  return apiResponse({ unreadMessages, liveTickets, unassigned });
});
