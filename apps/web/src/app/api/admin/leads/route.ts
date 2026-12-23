import { prisma } from "@goyal/db";
import { withAuth, apiResponse, withApiRoute, ADMIN_STAFF_ROLES } from "@/lib/api";

export const GET = withApiRoute("admin.leads.get", async (req: Request) => {
  const { error } = await withAuth(ADMIN_STAFF_ROLES);
  if (error) return error;

  const { searchParams } = new URL(req.url);
  const projectId = searchParams.get("projectId");
  const status = searchParams.get("status");
  const cpId = searchParams.get("cpId");
  const intentType = searchParams.get("intentType");

  const leads = await prisma.lead.findMany({
    where: {
      ...(projectId ? { projectId } : {}),
      ...(status === "ACTIVE" || status === "PUNCHED"
        ? { journeyStatus: { in: ["ACTIVE", "DRAFT"] as never } }
        : status && ["CONFIRMATION_PENDING", "DRAFT", "SUBMITTED", "APPROVED", "BOOKED", "REJECTED", "CORRECTION_PENDING", "LEAD_CONFIRMED"].includes(status)
          ? { journeyStatus: status as never }
          : status
            ? { id: "__invalid_status__" }
            : {}),
      ...(cpId ? { cpId } : {}),
      ...(intentType === "EOI" || intentType === "LEAD_ONLY"
        ? { intentType: intentType as "EOI" | "LEAD_ONLY" }
        : {}),
    },
    include: {
      project: { select: { name: true } },
      cp: { include: { user: { select: { name: true } } } },
      eoi: { select: { status: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return apiResponse(leads.map((l) => ({
    id: l.id,
    customerName: l.customerName,
    mobile: l.customerMobile,
    email: l.customerEmail,
    project: l.project.name,
    cpName: l.cp.user.name,
    siteVisitStatus: l.siteVisitStatus,
    journeyStatus: l.journeyStatus,
    leadStatus: l.journeyStatus,
    intentType: l.intentType,
    eoiStatus: l.eoi?.status || "N/A",
    dateAdded: l.createdAt,
  })));
});
