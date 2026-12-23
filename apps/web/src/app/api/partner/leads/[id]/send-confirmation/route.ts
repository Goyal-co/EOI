import { prisma } from "@goyal/db";
import { generateInviteToken } from "@goyal/auth";
import { withPartnerAuth, apiResponse, apiError, requireApprovedCP, withApiRoute } from "@/lib/api";
import { getCustomerConfirmUrl, NotificationService } from "@goyal/email";
import { getSMSProvider } from "@goyal/integrations";
import { leadScopeWhere } from "@/lib/partner-scope";
import { requireCpConfirmationFlowEnabled } from "@/lib/services/cp-confirmation-flow";

export const POST = withApiRoute("partner.leads.send-confirmation", async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { error, session } = await withPartnerAuth();
  if (error) return error;
  const cpError = await requireApprovedCP(session!);
  if (cpError) return cpError;
  const flowError = await requireCpConfirmationFlowEnabled();
  if (flowError) return flowError;

  const { id } = await params;

  const lead = await prisma.lead.findFirst({
    where: { id, cpId: session!.user.cpId!, ...leadScopeWhere(session!) },
    include: {
      project: true,
      cp: { include: { user: true } },
    },
  });

  if (!lead) return apiError("This lead was not found on your partner account. Refresh My Leads and open it again.", 404);
  if (!lead.customerEmail.trim()) {
    return apiError("This lead has no customer email. Add an email on the lead, then send confirmation.", 400);
  }
  if (lead.confirmationStatus === "ACCEPTED") {
    return apiError("This customer already accepted confirmation. You do not need to send it again.", 409);
  }
  if (lead.confirmationStatus === "REJECTED") {
    return apiError("This customer rejected the association. Punch a new lead if you need to register them again.", 409);
  }
  if (!["ACTIVE", "DRAFT", "CONFIRMATION_PENDING"].includes(lead.journeyStatus)) {
    return apiError("Confirmation can only be sent for a punched lead that is still open.", 409);
  }

  const inviteToken = lead.inviteToken || generateInviteToken();
  const acceptUrl = getCustomerConfirmUrl(inviteToken, "accept");
  const rejectUrl = getCustomerConfirmUrl(inviteToken, "reject");

  const emailResult = await NotificationService.notifyCustomerConfirmation({
    customerEmail: lead.customerEmail,
    customerName: lead.customerName,
    cpName: lead.cp.user.name || "Channel Partner",
    companyName: lead.cp.companyName || undefined,
    projectName: lead.project.name,
    projectLocation: lead.project.location,
    acceptUrl,
    rejectUrl,
    entityId: lead.id,
    leadId: lead.leadId || undefined,
    intentType: lead.intentType,
  });

  const emailSent = !!emailResult.success && !emailResult.skipped && !emailResult.mocked;

  if (emailSent || emailResult.mocked) {
    await prisma.lead.updateMany({
      where: {
        id: lead.id,
        journeyStatus: { in: ["ACTIVE", "DRAFT", "CONFIRMATION_PENDING"] },
      },
      data: {
        inviteToken,
        journeyStatus: "CONFIRMATION_PENDING",
        confirmationStatus: "PENDING",
        confirmationSentAt: new Date(),
        inviteExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });
  }

  if (emailSent) {
    const sms = getSMSProvider();
    await sms.sendSMS(
      lead.customerMobile,
      `Goyal Hariyana Projects: ${lead.cp.user.name} invites you to confirm your interest in ${lead.project.name}. Check your email for the confirmation link.`
    );
  }

  return apiResponse({
    success: emailSent,
    sentAt: new Date().toISOString(),
    emailError: emailSent
      ? undefined
      : emailResult.mocked
        ? "The confirmation email was not sent because email delivery is not configured. Ask admin to enable email, then resend from My Leads."
        : "The confirmation email could not be sent. Resend from My Leads. If it still fails, ask admin to check email delivery.",
    emailMocked: !!emailResult.mocked,
    ...(process.env.NODE_ENV !== "production"
      ? { devConfirmationLinks: { acceptUrl, rejectUrl } }
      : {}),
  });
});
