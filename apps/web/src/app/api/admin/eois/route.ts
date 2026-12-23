import { prisma } from "@goyal/db";
import { withAuth, apiResponse, withApiRoute, ADMIN_STAFF_ROLES } from "@/lib/api";
import { adminEoiWhere } from "@/lib/admin-eoi-filters";

export const GET = withApiRoute("admin.eois.get", async (req: Request) => {
  const { error } = await withAuth(ADMIN_STAFF_ROLES);
  if (error) return error;

  const { searchParams } = new URL(req.url);

  const eois = await prisma.eOI.findMany({
    where: adminEoiWhere({
      status: searchParams.get("status"),
      cpId: searchParams.get("cpId"),
      projectId: searchParams.get("projectId"),
      cheque: searchParams.get("cheque"),
      q: searchParams.get("q"),
    }),
    include: {
      lead: {
        select: {
          customerName: true,
          customerEmail: true,
          journeyStatus: true,
          fosName: true,
          teamMember: { select: { id: true, name: true } },
        },
      },
      project: { select: { name: true } },
      cp: { include: { user: { select: { name: true } } } },
    },
    orderBy: { createdAt: "desc" },
  });

  return apiResponse(eois.map((e) => ({
    id: e.id,
    referenceNumber: e.referenceNumber,
    status: e.status,
    journeyStatus: e.lead.journeyStatus,
    customerName: e.lead.customerName,
    customerEmail: e.lead.customerEmail,
    project: e.project.name,
    cpName: e.cp.user.name,
    teamMemberName: e.lead.teamMember?.name || e.lead.fosName || null,
    chequeUploaded: e.chequeUploaded,
    chequeNumber: e.chequeNumber,
    submittedAt: e.submittedAt,
    createdAt: e.createdAt,
    cpId: e.cpId,
    projectId: e.projectId,
  })));
});
