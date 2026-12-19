import { z } from "zod";
import { prisma } from "@goyal/db";
import { withPartnerAuth, apiResponse, apiError, requireApprovedCP, withApiRoute } from "@/lib/api";
import {
  evaluateIdentityLock,
  getIdentityPunchContext,
  resolvePartnerLockState,
} from "@/lib/leads/identity-context";
import { normalizeMobile } from "@/lib/leads/phone";
import { writeAudit, getIpFromRequest } from "@/lib/services/audit";
import { leadScopeWhere } from "@/lib/partner-scope";
import { requireCpConfirmationFlowEnabled } from "@/lib/services/cp-confirmation-flow";

const activateSchema = z.object({
  leadId: z.string().min(1, "Select a lead before activating."),
});

/**
 * Validate that this CP may re-activate an expired identity and return
 * punch-context so the UI can open the punch/map modal prefilled.
 */
export const POST = withApiRoute("partner.leads.activate", async (req: Request) => {
  const { error, session } = await withPartnerAuth();
  if (error) return error;
  const cpError = await requireApprovedCP(session!);
  if (cpError) return cpError;
  const flowError = await requireCpConfirmationFlowEnabled();
  if (flowError) return flowError;

  const body = await req.json().catch(() => null);
  const parsed = activateSchema.safeParse(body);
  if (!parsed.success) return apiError(parsed.error.errors[0].message);

  const cpId = session!.user.cpId!;
  const lead = await prisma.lead.findFirst({
    where: { id: parsed.data.leadId, cpId, ...leadScopeWhere(session!) },
    select: {
      id: true,
      leadId: true,
      customerName: true,
      customerMobile: true,
      customerEmail: true,
      projectId: true,
    },
  });
  if (!lead) return apiError("This lead was not found on your partner account. Refresh My Leads and open it again.", 404);

  const mobile = normalizeMobile(lead.customerMobile);
  const email = lead.customerEmail.trim().toLowerCase();

  const lock = await resolvePartnerLockState({ cpId, mobile, email });
  if (!lock.canActivate) {
    if (lock.lockStatus === "COOLDOWN") {
      return apiError(
        `You cannot reactivate this lead for ${lock.cooldownDaysRemaining} more day${
          lock.cooldownDaysRemaining === 1 ? "" : "s"
        } (prior-CP cooldown).`,
        409,
        "PRIOR_CP_COOLDOWN",
      );
    }
    if (lock.lockStatus === "ACTIVE") {
      return apiError("This lead is already under an active lock. Open My Leads and map the customer to another project instead of activating.", 409, "IDENTITY_LOCKED");
    }
    return apiError(
      "This lead cannot be activated right now. Another channel partner may currently hold the lock. Wait until their lock expires, then try Activate again.",
      409,
      "IDENTITY_LOCKED",
    );
  }

  const lockEval = await evaluateIdentityLock({ cpId, mobile, email });
  if (!lockEval.ok) {
    return apiError(lockEval.message, 409, lockEval.code);
  }

  const punchContext = await getIdentityPunchContext(cpId, mobile, email);

  await writeAudit({
    actorId: session!.user.id,
    action: "LEAD_ACTIVATE_REQUESTED",
    entityType: "Lead",
    entityId: lead.id,
    metadata: {
      publicLeadId: lead.leadId,
      mobile,
      email,
      availableProjects: punchContext.availableProjects.length,
    },
    ipAddress: getIpFromRequest(req),
  });

  return apiResponse({
    ok: true,
    leadId: lead.id,
    publicLeadId: lead.leadId || punchContext.publicLeadId,
    customerName: lead.customerName,
    customerMobile: mobile,
    customerEmail: email,
    availableProjects: punchContext.availableProjects,
    mappedProjects: punchContext.mappedProjects,
    lockExpiresAt: punchContext.lockExpiresAt,
    lockDaysRemaining: punchContext.lockDaysRemaining,
  });
});
