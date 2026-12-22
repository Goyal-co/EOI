import { prisma } from "@goyal/db";
import { getCRMProvider } from "@goyal/integrations";
import { decryptFormData } from "@/lib/services/form-data-pii";
import { isIndianMobile } from "@/lib/leads/phone";

type PunchResult = { success: boolean; crmId?: string };

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

/** Punch partner-created lead/EOI to Goyal Hariyana CRM and persist crm id. */
export async function punchPartnerLeadToCrm(params: {
  leadDbId: string;
  customerName: string;
  customerEmail: string;
  customerMobile: string;
  projectName: string;
  city?: string | null;
  fosName?: string | null;
  notes?: string | null;
  intentType: "EOI" | "LEAD_ONLY";
  publicLeadId?: string | null;
  channelPartnerId?: string | null;
  channelPartnerName?: string | null;
  channelPartnerMobile?: string | null;
  projectId?: string | null;
  projectHistory?: Array<Record<string, unknown>>;
}): Promise<PunchResult> {
  try {
    const crm = getCRMProvider();
    const publicLeadId = params.publicLeadId?.trim() || undefined;
    const notes = [
      params.notes?.trim() || undefined,
      publicLeadId ? `Partner Lead ID: ${publicLeadId}` : undefined,
    ]
      .filter(Boolean)
      .join(" | ");
    const result = await crm.syncLead({
      fullName: params.customerName,
      customerName: params.customerName,
      phone: params.customerMobile,
      mobile: params.customerMobile,
      email: params.customerEmail.trim() || undefined,
      projectName: params.projectName,
      projectId: params.projectId || undefined,
      city: params.city || undefined,
      fosName: params.fosName || undefined,
      notes: notes || undefined,
      intentType: params.intentType,
      sourceOfEnquiry:
        params.intentType === "LEAD_ONLY" ? "Partner Portal Lead" : "Partner Portal EOI",
      leadId: publicLeadId,
      publicLeadId,
      channelPartnerId: params.channelPartnerId || undefined,
      channelPartnerName: params.channelPartnerName || undefined,
      channelPartnerMobile: params.channelPartnerMobile || undefined,
      projectHistory: params.projectHistory,
      nationality: isIndianMobile(params.customerMobile) ? "Indian" : "Other",
    });

    if (result.crmId) {
      await prisma.lead.update({
        where: { id: params.leadDbId },
        data: { titanCrmId: result.crmId },
      });
    }
    return result;
  } catch (e) {
    console.error("[Goyal CRM] punchPartnerLeadToCrm failed:", e);
    return { success: false };
  }
}

/** Push site-visit done to Goyal CRM (matches CRM_LEAD_SYNC_PAYLOADS.siteVisit). */
export async function punchSiteVisitToCrm(params: {
  leadDbId: string;
  crmLeadId?: string | null;
  customerMobile: string;
  publicLeadId?: string | null;
  projectId?: string | null;
  projectName?: string | null;
  visitingCpId?: string | null;
  visitingCpName?: string | null;
  visitingCpMobile?: string | null;
  salespersonId?: string | null;
  salespersonName?: string | null;
  completedAt?: Date;
  projectHistory?: Array<Record<string, unknown>>;
  siteVisitHistory?: Array<Record<string, unknown>>;
  notes?: string | null;
}): Promise<PunchResult> {
  try {
    const crm = getCRMProvider();
    if (!crm.syncSiteVisit) {
      console.warn("[Goyal CRM] syncSiteVisit not implemented on provider");
      return { success: false };
    }
    const completedAt = params.completedAt || new Date();
    const day = completedAt.toISOString().slice(0, 10);
    const result = await crm.syncSiteVisit({
      crmLeadId: params.crmLeadId || undefined,
      phone: params.customerMobile,
      leadId: params.publicLeadId || undefined,
      publicLeadId: params.publicLeadId || undefined,
      projectId: params.projectId || undefined,
      projectName: params.projectName || undefined,
      visitingCpId: params.visitingCpId || undefined,
      visitingCpName: params.visitingCpName || undefined,
      visitingCpMobile: params.visitingCpMobile || undefined,
      salespersonId: params.salespersonId || undefined,
      salespersonName: params.salespersonName || undefined,
      siteVisit: true,
      siteVisitDone: true,
      siteVisitDate: day,
      siteVisitDoneDate: day,
      notes: params.notes || undefined,
      projectHistory: params.projectHistory,
      siteVisitHistory: params.siteVisitHistory,
    });
    if (result.crmId) {
      await prisma.lead.update({
        where: { id: params.leadDbId },
        data: { titanCrmId: result.crmId },
      });
    }
    return result;
  } catch (e) {
    console.error("[Goyal CRM] punchSiteVisitToCrm failed:", e);
    return { success: false };
  }
}

/** Punch submitted customer EOI (with KYC/address when available) to Goyal CRM. */
export async function punchSubmittedEoiToCrm(params: {
  leadDbId: string;
  customerName: string;
  customerEmail: string;
  customerMobile: string;
  projectName: string;
  city?: string | null;
  referenceNumber?: string | null;
  formData?: unknown;
  existingCrmId?: string | null;
}): Promise<PunchResult> {
  try {
    const form = decryptFormData(asRecord(params.formData));
    const personal = asRecord(form.personal);
    const address = asRecord(form.address);

    const crm = getCRMProvider();
    const result = await crm.syncEOI({
      fullName: String(personal.fullName || params.customerName),
      customerName: params.customerName,
      phone: String(personal.mobile || params.customerMobile),
      mobile: String(personal.mobile || params.customerMobile),
      email: String(personal.email || params.customerEmail),
      projectName: params.projectName,
      city: String(address.city || params.city || "") || undefined,
      dateOfBirth: typeof personal.dob === "string" ? personal.dob : undefined,
      communicationAddress:
        typeof address.currentAddress === "string" ? address.currentAddress : undefined,
      permanentAddress:
        typeof address.currentAddress === "string" ? address.currentAddress : undefined,
      occupation: typeof address.occupation === "string" ? address.occupation : undefined,
      organizationName:
        typeof address.companyName === "string" ? address.companyName : undefined,
      nationality: isIndianMobile(String(personal.mobile || params.customerMobile)) ? "Indian" : "Other",
      sourceOfEnquiry: "Customer EOI Portal",
      referenceNumber: params.referenceNumber || undefined,
    });

    if (result.crmId && result.crmId !== params.existingCrmId) {
      await prisma.lead.update({
        where: { id: params.leadDbId },
        data: { titanCrmId: result.crmId },
      });
    }
    return result;
  } catch (e) {
    console.error("[Goyal CRM] punchSubmittedEoiToCrm failed:", e);
    return { success: false };
  }
}
