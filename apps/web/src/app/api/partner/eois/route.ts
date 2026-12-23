import { prisma } from "@goyal/db";
import { withPartnerAuth, apiResponse, requireApprovedCP, withApiRoute } from "@/lib/api";
import { eoiScopeWhere } from "@/lib/partner-scope";
import { maskFormData } from "@/lib/services/form-data-pii";

export const GET = withApiRoute("partner.eois.get", async (req: Request) => {
  const { error, session } = await withPartnerAuth();
  if (error) return error;
  const cpError = await requireApprovedCP(session!);
  if (cpError) return cpError;

  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");

  const eoiStatuses = ["PENDING_SUBMISSION", "DRAFT", "SUBMITTED", "UNDER_REVIEW", "APPROVED", "REJECTED", "CORRECTION_REQUESTED", "CLOSED"];
  let statusFilter: Record<string, unknown> = {};
  if (status === "submitted") {
    statusFilter = { status: { in: ["SUBMITTED", "UNDER_REVIEW"] } };
  } else if (status === "pending") {
    statusFilter = { status: { in: ["DRAFT", "PENDING_SUBMISSION", "CORRECTION_REQUESTED"] } };
  } else if (status && eoiStatuses.includes(status)) {
    statusFilter = { status: status as never };
  } else if (status) {
    return apiResponse([]);
  }

  const eois = await prisma.eOI.findMany({
    where: { cpId: session!.user.cpId!, ...eoiScopeWhere(session!), ...statusFilter },
    include: {
      lead: { select: { customerName: true, customerEmail: true } },
      project: { select: { name: true } },
      documents: {
        where: { type: { in: ["EOI_DOCUMENT", "CHEQUE"] } },
        select: { id: true, type: true, fileName: true, fileUrl: true },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  return apiResponse(eois.map((eoi) => ({
    ...eoi,
    formData: maskFormData((eoi.formData as Record<string, unknown>) || {}),
  })));
});
