import { prisma } from "@goyal/db";
import {
  withPartnerAuth,
  apiResponse,
  apiError,
  requireApprovedCP,
  withApiRoute,
} from "@/lib/api";
import { eoiScopeWhere } from "@/lib/partner-scope";
import { maskFormData } from "@/lib/services/form-data-pii";

export const GET = withApiRoute("partner.eois.getOne", async (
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
    include: {
      lead: {
        select: {
          customerName: true,
          customerEmail: true,
          customerMobile: true,
          configuration: true,
          fosName: true,
        },
      },
      project: { select: { name: true } },
      documents: {
        where: { type: { in: ["EOI_DOCUMENT", "CHEQUE"] } },
        orderBy: { uploadedAt: "desc" },
      },
    },
  });
  if (!eoi) return apiError("This EOI was not found on your partner account. Refresh My EOIs and open it again.", 404);

  return apiResponse({
    ...eoi,
    formData: maskFormData((eoi.formData as Record<string, unknown>) || {}),
  });
});
