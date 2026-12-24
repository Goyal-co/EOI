import { prisma } from "@goyal/db";
import { generateInviteToken } from "@goyal/auth";
import { getCustomerConfirmUrl, NotificationService } from "@goyal/email";
import { optionalCustomerEmail, sameCustomerContactClauses } from "@/lib/leads/identity";
import { isValidMobile, normalizeMobile } from "@/lib/leads/phone";
import { isCpConfirmationFlowEnabled } from "@/lib/services/cp-confirmation-flow";
import { deferWork } from "@/lib/defer";

export async function updateLeadCustomerContact(params: {
  leadId: string;
  cpId: string;
  email?: string;
  mobile?: string;
}) {
  const lead = await prisma.lead.findFirst({
    where: { id: params.leadId, cpId: params.cpId },
    select: {
      id: true,
      projectId: true,
      customerEmail: true,
      customerMobile: true,
      identityId: true,
      journeyStatus: true,
      confirmationStatus: true,
      inviteToken: true,
      customerName: true,
      leadId: true,
      intentType: true,
      project: { select: { name: true, location: true } },
      cp: { select: { companyName: true, user: { select: { name: true } } } },
    },
  });
  if (!lead) {
    throw new Error("This lead was not found on your partner account. Refresh My Leads and open it again.");
  }

  if (lead.journeyStatus === "BOOKED") {
    throw new Error("Contact details cannot be changed after this customer is booked.");
  }
  if (["SUBMITTED", "APPROVED", "CORRECTION_PENDING", "REJECTED"].includes(lead.journeyStatus)) {
    throw new Error("Contact details cannot be changed after this EOI has been submitted.");
  }

  const nextEmail = params.email !== undefined
    ? optionalCustomerEmail(params.email)
    : lead.customerEmail;
  const nextMobile = params.mobile !== undefined
    ? normalizeMobile(params.mobile)
    : lead.customerMobile;

  if (nextEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
    throw new Error("Enter a valid customer email address, for example name@email.com.");
  }
  if (params.mobile !== undefined && !isValidMobile(nextMobile)) {
    throw new Error("Enter a valid mobile number. India: 10 digits starting with 6–9. Other countries: include + and country code, for example +14155552671.");
  }

  if (nextEmail === lead.customerEmail && nextMobile === lead.customerMobile) {
    return prisma.lead.findFirstOrThrow({ where: { id: lead.id } });
  }

  const duplicate = await prisma.lead.findFirst({
    where: {
      cpId: params.cpId,
      projectId: lead.projectId,
      id: { not: lead.id },
      journeyStatus: { not: "REJECTED" },
      OR: [
        ...sameCustomerContactClauses(nextMobile, nextEmail),
      ],
    },
    select: { id: true },
  });
  if (duplicate) {
    throw new Error("Another lead on this project already uses that mobile. Open that lead, or use a different mobile.");
  }

  const hadEmail = Boolean(lead.customerEmail.trim());
  const hasEmail = Boolean(nextEmail);
  const openJourney = ["ACTIVE", "DRAFT", "CONFIRMATION_PENDING"].includes(lead.journeyStatus);
  const emailChanged = hadEmail && hasEmail && nextEmail !== lead.customerEmail.trim().toLowerCase();
  const emailAdded = !hadEmail && hasEmail && openJourney && (!lead.confirmationStatus || lead.confirmationStatus === "PENDING");
  const emailRemoved = hadEmail && !hasEmail && lead.journeyStatus === "CONFIRMATION_PENDING";
  const inviteToken = lead.inviteToken || generateInviteToken();
  const shouldNotify =
    (emailAdded || (emailChanged && openJourney && lead.confirmationStatus === "PENDING")) &&
    (await isCpConfirmationFlowEnabled());

  const updated = await prisma.lead.update({
    where: { id: lead.id },
    data: {
      customerEmail: nextEmail,
      customerMobile: nextMobile,
      ...(shouldNotify
        ? {
            inviteToken,
            journeyStatus: "CONFIRMATION_PENDING" as const,
            confirmationStatus: "PENDING" as const,
            confirmationSentAt: new Date(),
            inviteExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          }
        : emailRemoved
          ? {
              journeyStatus: "ACTIVE" as const,
              confirmationStatus: null,
              confirmationSentAt: null,
            }
          : lead.journeyStatus === "DRAFT"
            ? { journeyStatus: "ACTIVE" as const }
            : {}),
      ...(openJourney && ((hadEmail && !hasEmail) || (shouldNotify && emailChanged)) ? { customerId: null } : {}),
    },
  });
  if (openJourney && ((hadEmail && !hasEmail) || (shouldNotify && emailChanged))) {
    await prisma.eOI.updateMany({
      where: { leadId: lead.id },
      data: { customerId: null },
    });
  }

  if (lead.identityId) {
    const identity = await prisma.leadIdentity.findUnique({
      where: { id: lead.identityId },
      select: { primaryEmail: true, primaryPhone: true },
    });
    if (identity) {
      const identityEmail = identity.primaryEmail.trim().toLowerCase();
      const previousEmail = lead.customerEmail.trim().toLowerCase();
      await prisma.leadIdentity.update({
        where: { id: lead.identityId },
        data: {
          primaryEmail: !identityEmail || identityEmail === previousEmail ? nextEmail : identity.primaryEmail,
          primaryPhone: !identity.primaryPhone || identity.primaryPhone === lead.customerMobile
            ? nextMobile
            : identity.primaryPhone,
        },
      });
    }
  }

  if (
    hasEmail
    && !shouldNotify
    && lead.intentType === "EOI"
    && (emailAdded || emailChanged)
  ) {
    try {
      const { ensureCustomerCredentials } = await import("@/lib/customer/credentials");
      const creds = await ensureCustomerCredentials({
        email: nextEmail,
        name: lead.customerName,
        mobile: nextMobile,
      });
      const customer = await prisma.customer.findFirst({
        where: { userId: creds.userId },
        select: { id: true },
      });
      if (customer) {
        await prisma.lead.update({ where: { id: lead.id }, data: { customerId: customer.id } });
        await prisma.eOI.updateMany({
          where: { leadId: lead.id },
          data: { customerId: customer.id },
        });
        updated.customerId = customer.id;
        if (creds.password) {
          const { getCustomerLoginUrl } = await import("@goyal/email");
          const customerLoginUrl = getCustomerLoginUrl();
          deferWork("partner.lead.contact-customer-access", async () => {
            try {
              await NotificationService.notifyEOIInvitation({
                customerEmail: nextEmail,
                customerName: lead.customerName,
                cpName: lead.cp.user.name || "Channel Partner",
                projectName: lead.project.name,
                projectLocation: lead.project.location,
                startingPrice: "",
                inviteUrl: customerLoginUrl,
                customerLoginUrl,
                password: creds.password,
                leadId: lead.leadId || undefined,
              });
            } catch (e) {
              console.error("[Partner leads] customer access email after contact update failed:", e);
            }
          });
        }
      }
    } catch (e) {
      console.error("[Partner leads] customer access after contact update failed:", e);
    }
  }

  if (shouldNotify) {
    deferWork("partner.lead.contact-confirmation", async () => {
      try {
        const emailResult = await NotificationService.notifyCustomerConfirmation({
          customerEmail: nextEmail,
          customerName: lead.customerName,
          cpName: lead.cp.user.name || "Channel Partner",
          companyName: lead.cp.companyName || undefined,
          projectName: lead.project.name,
          projectLocation: lead.project.location,
          acceptUrl: getCustomerConfirmUrl(inviteToken, "accept"),
          rejectUrl: getCustomerConfirmUrl(inviteToken, "reject"),
          entityId: lead.id,
          leadId: lead.leadId || undefined,
          intentType: lead.intentType,
        });
        if (!emailResult.success || emailResult.skipped) {
          await prisma.lead.updateMany({
            where: { id: lead.id, journeyStatus: "CONFIRMATION_PENDING" },
            data: { journeyStatus: "ACTIVE", confirmationSentAt: null },
          });
        }
      } catch (e) {
        console.error("[Partner leads] confirmation after email update failed:", e);
        await prisma.lead.updateMany({
          where: { id: lead.id, journeyStatus: "CONFIRMATION_PENDING" },
          data: { journeyStatus: "ACTIVE", confirmationSentAt: null },
        }).catch(() => undefined);
      }
    });
  }

  return Object.assign(updated, { confirmationQueued: shouldNotify });
}
