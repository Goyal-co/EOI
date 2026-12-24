import { prisma } from "@goyal/db";
import {
  withPartnerAuth,
  apiResponse,
  apiError,
  requireApprovedCP,
  withApiRoute,
} from "@/lib/api";
import { eoiScopeWhere } from "@/lib/partner-scope";
import { EOIEngine } from "@/lib/services/eoi-engine";

export const POST = withApiRoute("partner.eois.resubmit", async (
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) => {
  const { error, session } = await withPartnerAuth();
  if (error) return error;
  const cpError = await requireApprovedCP(session!);
  if (cpError) return cpError;

  const { id } = await params;
  const eoi = await prisma.eOI.findFirst({
    where: { id, cpId: session!.user.cpId!, ...eoiScopeWhere(session!) },
    include: { documents: { select: { type: true } }, project: { select: { eoiStatus: true, status: true } } },
  });
  if (!eoi) return apiError("This EOI was not found on your partner account. Refresh My EOIs and open it again.", 404);
  if (eoi.filledBy !== "CP") {
    return apiError("Only Channel Partner EOIs can be resubmitted from the partner portal. Ask the customer to correct their EOI form.", 400);
  }
  if (!["CORRECTION_REQUESTED", "PENDING_SUBMISSION", "DRAFT"].includes(eoi.status)) {
    return apiError("This EOI is not awaiting submission. Wait until admin requests a correction, then resubmit.", 400);
  }
  if (eoi.project.status === "INACTIVE") {
    return apiError("This project is inactive. Contact admin before resubmitting this EOI.", 400);
  }
  if (eoi.project.eoiStatus !== "OPEN" && eoi.status !== "CORRECTION_REQUESTED") {
    return apiError("EOI submission is closed for this project. Contact admin if this EOI still needs to be submitted.", 400);
  }

  const types = new Set(eoi.documents.map((d) => d.type));
  if (!types.has("EOI_DOCUMENT") || !types.has("CHEQUE")) {
    return apiError("Upload both the EOI document and cancelled cheque before resubmitting.", 400);
  }

  const updated = await EOIEngine.transition({
    eoiId: eoi.id,
    toStatus: "SUBMITTED",
    actorId: session!.user.id,
    chequeUploaded: true,
    expectedStatus: eoi.status,
  });

  const { formData: _formData, ...visible } = updated;
  return apiResponse(visible);
});
