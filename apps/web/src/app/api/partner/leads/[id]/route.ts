import { prisma } from "@goyal/db";
import { leadPatchSchema } from "@goyal/types";
import { withPartnerAuth, apiResponse, apiError, requireApprovedCP, withApiRoute } from "@/lib/api";
import { leadScopeWhere, leadBelongsToSession } from "@/lib/partner-scope";
import { updateLeadCustomerContact } from "@/lib/services/lead-contact-update";

function resolveSiteVisit(data: {
  siteVisitStatus?: "NOT_SCHEDULED" | "SCHEDULED" | "COMPLETED" | "CANCELLED";
  siteVisitDate?: string | null;
}) {
  const patch: {
    siteVisitStatus?: "NOT_SCHEDULED" | "SCHEDULED" | "COMPLETED" | "CANCELLED";
    siteVisitDate?: Date | null;
  } = {};

  if (data.siteVisitDate !== undefined) {
    if (!data.siteVisitDate) {
      patch.siteVisitDate = null;
    } else {
      const date = new Date(data.siteVisitDate.includes("T") ? data.siteVisitDate : `${data.siteVisitDate}T12:00:00.000Z`);
      if (Number.isNaN(date.getTime())) {
        throw new Error("Enter a valid site visit date.");
      }
      patch.siteVisitDate = date;
    }
  }

  if (data.siteVisitStatus !== undefined) {
    patch.siteVisitStatus = data.siteVisitStatus;
  }

  const status = patch.siteVisitStatus;
  const visitDate = patch.siteVisitDate;

  if (status === "NOT_SCHEDULED") {
    patch.siteVisitDate = null;
  }

  if (status === "SCHEDULED" || (status === undefined && visitDate)) {
    patch.siteVisitStatus = "SCHEDULED";
  }

  if (status === "COMPLETED") {
    throw new Error("Partners cannot mark a site visit complete. Reception records the visit at the desk.");
  }

  return patch;
}

export const PATCH = withApiRoute("partner.leads.patch", async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { error, session } = await withPartnerAuth();
  if (error) return error;
  const cpError = await requireApprovedCP(session!);
  if (cpError) return cpError;

  const { id } = await params;
  const body = await req.json();
  const parsed = leadPatchSchema.safeParse(body);
  if (!parsed.success) return apiError(parsed.error.errors[0].message);

  const lead = await prisma.lead.findFirst({
    where: { id, cpId: session!.user.cpId!, ...leadScopeWhere(session!) },
  });
  if (!lead) return apiError("This lead was not found on your partner account. Refresh My Leads and open it again.", 404);
  if (!leadBelongsToSession(session!, lead)) return apiError("This lead was not found on your partner account. Refresh My Leads and open it again.", 404);

  let updated = lead;
  const hasSiteVisitPatch =
    parsed.data.siteVisitStatus !== undefined || parsed.data.siteVisitDate !== undefined;
  let patch: ReturnType<typeof resolveSiteVisit> | undefined;
  if (hasSiteVisitPatch) {
    if (lead.siteVisitStatus === "COMPLETED") {
      return apiError(
        "Reception already marked this site visit complete. Partners cannot change it after that.",
        409,
      );
    }
    try {
      patch = resolveSiteVisit(parsed.data);
    } catch (e) {
      return apiError(e instanceof Error ? e.message : "Could not update the site visit. Choose a date and try again.", 400, undefined, { cause: e });
    }
    if (parsed.data.siteVisitStatus === "SCHEDULED" && !parsed.data.siteVisitDate && !lead.siteVisitDate) {
      return apiError("Choose a site visit date before scheduling.");
    }
  }

  if (parsed.data.email !== undefined || parsed.data.mobile !== undefined) {
    try {
      updated = await updateLeadCustomerContact({
        leadId: id,
        cpId: session!.user.cpId!,
        email: parsed.data.email,
        mobile: parsed.data.mobile,
      });
    } catch (e) {
      return apiError(e instanceof Error ? e.message : "Could not update contact details. Check the email and mobile, then save again.", 400);
    }
  }

  const confirmationQueued = Boolean((updated as { confirmationQueued?: boolean }).confirmationQueued);
  if (!hasSiteVisitPatch || !patch) {
    const { inviteToken: _inviteToken, ...visible } = updated;
    return apiResponse({ ...visible, confirmationQueued });
  }

  updated = await prisma.lead.update({
    where: { id },
    data: patch,
  });

  const { inviteToken: _inviteToken, ...visible } = updated;
  return apiResponse(visible);
});
