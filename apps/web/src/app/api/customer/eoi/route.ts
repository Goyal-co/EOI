import { prisma, Prisma } from "@goyal/db";
import { customerEoiStepSchema } from "@goyal/types";
import { withAuth, apiResponse, apiError, withApiRoute } from "@/lib/api";
import { EOIEngine } from "@/lib/services/eoi-engine";
import { decryptFormData, encryptFormData } from "@/lib/services/form-data-pii";
import { getSystemSettings } from "@/lib/services/system-settings";

import { customerEmailLeadFilter, resolveCustomerEoi } from "@/lib/customer/eoi-resolver";
import { isValidMobile, normalizeMobile } from "@/lib/leads/phone";
import {
  resolveRequiredDocumentTypes,
  formatMissingDocumentLabels,
} from "@/lib/required-documents";

const EDITABLE_STATUSES = ["DRAFT", "PENDING_SUBMISSION", "CORRECTION_REQUESTED"];
const LOCKED_STATUSES = ["SUBMITTED", "UNDER_REVIEW", "APPROVED", "REJECTED", "CLOSED"];

export const GET = withApiRoute("customer.eoi.get", async (req: Request) => {
  const { error, session } = await withAuth(["CUSTOMER"]);
  if (error) return error;

  const { searchParams } = new URL(req.url);
  const eoiId = searchParams.get("eoiId");

  const eoi = await resolveCustomerEoi(session!.user.id, session!.user.email!, eoiId);

  if (!eoi) return apiResponse(null);

  const full = await prisma.eOI.findUnique({
    where: { id: eoi.id },
    include: {
      lead: true,
      project: { include: { eoiRules: true } },
      documents: true,
      approvalActions: { orderBy: { createdAt: "desc" } },
    },
  });

  if (!full) return apiResponse(null);
  const { inviteToken: _inviteToken, ...visibleLead } = full.lead;
  return apiResponse({
    ...full,
    lead: visibleLead,
    formData: decryptFormData((full.formData as Record<string, unknown>) || {}),
  });
});

export const PUT = withApiRoute("customer.eoi.put", async (req: Request) => {
  const { error, session } = await withAuth(["CUSTOMER"]);
  if (error) return error;

  const { searchParams } = new URL(req.url);
  const eoiIdParam = searchParams.get("eoiId");

  const settings = await getSystemSettings();
  const body = await req.json();
  const parsed = customerEoiStepSchema.safeParse(body);
  if (!parsed.success) return apiError(parsed.error.errors[0].message);
  const { step, data, submit } = parsed.data;

  let resolved = await resolveCustomerEoi(session!.user.id, session!.user.email!, eoiIdParam);

  if (!resolved && !eoiIdParam) {
    const sessionEmail = (session!.user.email || "").trim().toLowerCase();
    if (!sessionEmail) return apiError("No active EOI found");
    const contact = await customerEmailLeadFilter(session!.user.id, sessionEmail);
    const lead = await prisma.lead.findFirst({
      where: {
        ...contact,
        intentType: "EOI",
        customerId: null,
        OR: [
          { confirmationStatus: "ACCEPTED" },
          { confirmationStatus: null, journeyStatus: { not: "REJECTED" } },
        ],
      },
      orderBy: { createdAt: "desc" },
    });
    if (!lead) return apiError("No active EOI found");

    resolved = await prisma.eOI.findFirst({ where: { leadId: lead.id, customerId: null } });
    if (!resolved) return apiError("No active EOI found");

    const customer = await prisma.customer.findUnique({
      where: { userId: session!.user.id },
    });
    if (customer) {
      await prisma.eOI.update({
        where: { id: resolved.id },
        data: { customerId: customer.id },
      });
    }
  }

  if (!resolved) return apiError("No active EOI found");

  const eoi = await prisma.eOI.findUnique({
    where: { id: resolved.id },
    include: { documents: true, project: { include: { eoiRules: true } }, lead: true },
  });
  if (!eoi) return apiError("No active EOI found");

  if (eoi.filledBy === "CP") {
    return apiError(
      "This EOI was submitted by your channel partner. Please contact them for updates.",
      403,
      "CP_FILLED_EOI",
    );
  }

  if (LOCKED_STATUSES.includes(eoi.status)) {
    return apiError("This EOI has already been submitted and can no longer be edited.", 403);
  }

  if (eoi.status === "CORRECTION_REQUESTED" && !settings.eoiRules.allowCorrections) {
    return apiError("Corrections are not allowed for this application", 403);
  }

  const currentFormData = decryptFormData((eoi.formData as Record<string, unknown>) || {});
  const previousStep = (currentFormData[step] && typeof currentFormData[step] === "object")
    ? currentFormData[step] as Record<string, unknown>
    : {};
  let stepData = { ...previousStep, ...(data as Record<string, unknown>) };

  if (step === "personal") {
    try {
      const { getKYCProvider } = await import("@goyal/integrations");
      const kyc = getKYCProvider();
      const personal = data as { panNumber?: string; aadhaarNumber?: string };
      const panResult = personal.panNumber ? await kyc.verifyPAN(personal.panNumber) : null;
      const aadhaarResult = personal.aadhaarNumber ? await kyc.verifyAadhaar(personal.aadhaarNumber) : null;
      stepData = {
        ...stepData,
        kycVerification: {
          pan: panResult,
          aadhaar: aadhaarResult,
          verifiedAt: new Date().toISOString(),
        },
      };
    } catch (e) {
      console.error("[KYC] verification failed:", e);
    }
  }

  const updatedFormData = encryptFormData({ ...currentFormData, [step]: stepData });

  if (submit) {
    if (eoi.project.status === "INACTIVE") {
      return apiError("This project is inactive. Contact your channel partner before submitting this EOI.", 400);
    }
    if (eoi.project.eoiStatus !== "OPEN" && eoi.status !== "CORRECTION_REQUESTED") {
      return apiError("EOI submission is closed for this project. Contact your channel partner.", 400);
    }
    const plainForm = decryptFormData(updatedFormData);
    const personal = (plainForm.personal || {}) as Record<string, unknown>;
    const address = (plainForm.address || {}) as Record<string, unknown>;
    const unitPreference = (plainForm.unitPreference || {}) as Record<string, unknown>;
    const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
    const missingPersonal = [
      ["fullName", "full name"],
      ["dob", "date of birth"],
      ["gender", "gender"],
      ["mobile", "mobile number"],
      ["panNumber", "PAN number"],
      ["aadhaarNumber", "Aadhaar number"],
    ].filter(([key]) => !text(personal[key]));
    if (missingPersonal.length > 0) {
      return apiError(`Complete the personal details before submitting: ${missingPersonal.map(([, label]) => label).join(", ")}.`);
    }
    const personalEmail = text(personal.email);
    if (personalEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(personalEmail)) {
      return apiError("Enter a valid customer email address, for example name@email.com.");
    }
    if (!isValidMobile(normalizeMobile(text(personal.mobile)))) {
      return apiError("Enter a valid mobile number. India: 10 digits starting with 6–9. Other countries: include + and country code.");
    }
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(text(personal.panNumber).toUpperCase())) {
      return apiError("Enter a valid PAN number, for example ABCDE1234F.");
    }
    if (!/^\d{12}$/.test(text(personal.aadhaarNumber))) {
      return apiError("Enter a 12-digit Aadhaar number.");
    }
    const missingAddress = [
      ["currentAddress", "current address"],
      ["city", "city"],
      ["state", "state"],
      ["pincode", "pincode"],
      ["occupation", "occupation"],
      ["annualIncome", "annual income"],
    ].filter(([key]) => !text(address[key]));
    if (missingAddress.length > 0) {
      return apiError(`Complete the address details before submitting: ${missingAddress.map(([, label]) => label).join(", ")}.`);
    }
    if (!text(unitPreference.preferredConfiguration) || !text(unitPreference.budgetRange)) {
      return apiError("Select a preferred configuration and budget range before submitting.");
    }
    const bankDetails = (updatedFormData.bankDetails || {}) as { chequeNumber?: string };
    const chequeDoc = eoi.documents.find((d) => d.type === "CHEQUE");

    if (settings.eoiRules.requireCheque) {
      if (!bankDetails.chequeNumber) {
        return apiError("Cancelled cheque number is required");
      }
      if (!chequeDoc) {
        return apiError("Cancelled cheque image upload is required");
      }
    }

    const projectRule = eoi.project.eoiRules[0];
    const requiredTypes = projectRule?.requiredDocuments?.length
      ? resolveRequiredDocumentTypes(projectRule.requiredDocuments)
      : [];

    if (requiredTypes.length > 0) {
      const uploadedTypes = new Set(eoi.documents.map((d) => d.type));
      const missing = requiredTypes.filter((t) => !uploadedTypes.has(t));
      if (missing.length > 0) {
        return apiError(`Missing required documents: ${formatMissingDocumentLabels(missing)}`);
      }
    }

    try {
      if (EDITABLE_STATUSES.includes(eoi.status)) {
        await prisma.eOI.update({
          where: { id: eoi.id },
          data: {
            formData: updatedFormData as Prisma.InputJsonValue,
            status: eoi.status === "CORRECTION_REQUESTED" ? "CORRECTION_REQUESTED" : "DRAFT",
            chequeNumber: bankDetails.chequeNumber,
            chequeUploaded: !!chequeDoc,
          },
        });
        const result = await EOIEngine.transition({
          eoiId: eoi.id,
          toStatus: "SUBMITTED",
          actorId: session!.user.id,
          chequeNumber: bankDetails.chequeNumber,
          chequeUploaded: !!chequeDoc,
        });
        return apiResponse({
          ...result,
          formData: decryptFormData((result.formData as Record<string, unknown>) || {}),
        });
      }
      return apiError("EOI cannot be submitted in current status");
    } catch (e) {
      await prisma.eOI.updateMany({
        where: { id: eoi.id, status: eoi.status === "CORRECTION_REQUESTED" ? "CORRECTION_REQUESTED" : "DRAFT" },
        data: { status: eoi.status },
      }).catch(() => undefined);
      return apiError((e as Error).message);
    }
  }

  const updated = await prisma.eOI.update({
    where: { id: eoi.id },
    data: {
      formData: updatedFormData as Prisma.InputJsonValue,
      status: eoi.status === "PENDING_SUBMISSION" ? "DRAFT" : eoi.status,
    },
  });

  // Saving the EOI form must not turn an already punched lead back into a draft.
  return apiResponse({
    ...updated,
    formData: decryptFormData((updated.formData as Record<string, unknown>) || {}),
  });
});
