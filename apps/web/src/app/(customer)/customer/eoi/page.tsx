"use client";

import { Suspense, useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  MultiStepForm, Input, Select, Textarea, LoadingSkeleton, EmptyState, PageHeader, useToast,
} from "@goyal/ui";
import { useCustomerEOI, useCustomerDocuments } from "@/lib/hooks";
import { customerPath, useCustomerEoiId } from "@/components/customer/project-switcher";
import { isValidMobile, normalizeMobile } from "@/lib/leads/phone";
import { parseProjectUnitPreferences, budgetRangesForUnit } from "@/lib/project-unit-preferences";
import { CustomerDocumentUploads, type CustomerDocumentRecord } from "@/components/customer/customer-document-uploads";
import {
  resolveRequiredDocumentTypes,
  formatMissingDocumentLabels,
  CUSTOMER_EOI_DOCUMENT_TYPES,
} from "@/lib/required-documents";
import type {
  EOIPersonalDetails, EOIAddress, EOIUnitPreference, EOIBankDetails,
} from "@goyal/types";

const STEPS = [
  { id: "personal", title: "Personal", description: "Your identity and contact details" },
  { id: "address", title: "Address", description: "Current address and occupation" },
  { id: "unitPreference", title: "Unit Preference", description: "Preferred configuration and budget" },
  { id: "bankDetails", title: "Bank Details", description: "EOI cheque information" },
  { id: "documents", title: "Documents", description: "Upload PAN, Aadhaar, and EOI cheque" },
  { id: "review", title: "Review", description: "Review and submit your EOI" },
];

const STEP_KEYS = ["personal", "address", "unitPreference", "bankDetails"] as const;
const DOCUMENTS_STEP = 4;
const REVIEW_STEP = 5;

type FormData = {
  personal: Partial<EOIPersonalDetails>;
  address: Partial<EOIAddress>;
  unitPreference: Partial<EOIUnitPreference>;
  bankDetails: Partial<EOIBankDetails>;
};

const EMPTY_FORM: FormData = {
  personal: {},
  address: {},
  unitPreference: {},
  bankDetails: {},
};

function CustomerEOIContent() {
  const router = useRouter();
  const { addToast } = useToast();
  const eoiId = useCustomerEoiId();
  const { data: eoi, isLoading } = useCustomerEOI(eoiId);
  const { data: documentsData } = useCustomerDocuments(eoiId);
  const [currentStep, setCurrentStep] = useState(0);
  const [formData, setFormData] = useState<FormData>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const documents = (documentsData || eoi?.documents || []) as CustomerDocumentRecord[];

  const requiredDocTypes = useMemo(() => {
    const rule = (eoi?.project as { eoiRules?: { requiredDocuments?: string[] }[] } | undefined)
      ?.eoiRules?.[0];
    if (rule?.requiredDocuments?.length) {
      const resolved = resolveRequiredDocumentTypes(rule.requiredDocuments);
      if (resolved.length > 0) return resolved;
    }
    return [...CUSTOMER_EOI_DOCUMENT_TYPES];
  }, [eoi]);

  const unitOptions = useMemo(() => {
    const projectPrefs = parseProjectUnitPreferences(
      (eoi?.project as { unitPreferences?: unknown } | undefined)?.unitPreferences,
    );
    const labels = projectPrefs.length
      ? projectPrefs.map((pref) => pref.label)
      : ["1 BHK", "2 BHK", "3 BHK", "4 BHK", "Penthouse"];
    const current = (formData.unitPreference.preferredConfiguration || "").trim();
    if (current && !labels.includes(current)) labels.unshift(current);
    return labels.map((label) => ({ value: label, label }));
  }, [eoi, formData.unitPreference.preferredConfiguration]);

  const budgetOptions = useMemo(() => {
    const projectPrefs = parseProjectUnitPreferences(
      (eoi?.project as { unitPreferences?: unknown } | undefined)?.unitPreferences,
    );
    const selected = (formData.unitPreference.preferredConfiguration || "").trim();
    const projectBudgets = budgetRangesForUnit(projectPrefs, selected);
    const ranges = projectBudgets.length
      ? projectBudgets
      : projectPrefs.length
        ? [...new Set(projectPrefs.flatMap((pref) => pref.budgetRanges))]
        : ["Below 1 Cr", "1-2 Cr", "2-3 Cr", "3-5 Cr", "Above 5 Cr"];
    const current = (formData.unitPreference.budgetRange || "").trim();
    if (current && !ranges.includes(current)) ranges.unshift(current);
    return ranges.map((range) => ({ value: range, label: range }));
  }, [eoi, formData.unitPreference.preferredConfiguration, formData.unitPreference.budgetRange]);

  useEffect(() => {
    if (eoi?.formData) {
      const saved = eoi.formData as Record<string, unknown>;
      setFormData({
        personal: (saved.personal as FormData["personal"]) || {},
        address: (saved.address as FormData["address"]) || {},
        unitPreference: (saved.unitPreference as FormData["unitPreference"]) || {},
        bankDetails: (saved.bankDetails as FormData["bankDetails"]) || {},
      });
    }
    const lead = eoi?.lead;
    if (lead) {
      setFormData((prev) => ({
        ...prev,
        personal: {
          ...prev.personal,
          fullName: prev.personal.fullName || lead.customerName,
          email: prev.personal.email !== undefined ? prev.personal.email : (lead.customerEmail || ""),
          mobile: prev.personal.mobile || lead.customerMobile,
        },
        unitPreference: {
          ...prev.unitPreference,
          preferredConfiguration: prev.unitPreference.preferredConfiguration || lead.configuration || "",
          budgetRange: prev.unitPreference.budgetRange || lead.budget || "",
        },
        address: {
          ...prev.address,
          city: prev.address.city || lead.city || "",
        },
      }));
    }
  }, [eoi]);

  const updateField = <K extends keyof FormData>(
    step: K,
    field: keyof FormData[K],
    value: string
  ) => {
    setFormData((prev) => ({
      ...prev,
      [step]: { ...prev[step], [field]: value },
    }));
  };

  const getMissingRequiredDocs = () => {
    const uploaded = new Set(documents.map((d) => d.type));
    return requiredDocTypes.filter((t) => !uploaded.has(t));
  };

  const saveStep = async (submit = false) => {
    setSaving(true);
    const stepKey = currentStep < 4 ? STEP_KEYS[currentStep] : "bankDetails";
    const data = currentStep < 4 ? formData[STEP_KEYS[currentStep]] : formData.bankDetails;

    const eoiQuery = eoiId ? `?eoiId=${encodeURIComponent(eoiId)}` : "";
    const res = await fetch(`/api/customer/eoi${eoiQuery}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        step: submit ? "bankDetails" : stepKey,
        data,
        submit,
      }),
    });

    setSaving(false);

    if (!res.ok) {
      const err = await res.json();
      addToast({ type: "error", title: "Save failed", message: err.error || "Failed to save" });
      return false;
    }

    if (submit) {
      router.push(customerPath("/customer/eoi/success", eoiId));
      return true;
    }
    return true;
  };

  const stepError = (): string | null => {
    const value = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    if (currentStep === 0) {
      if (value(formData.personal.fullName).length < 2) return "Enter your full name.";
      if (!value(formData.personal.dob)) return "Enter your date of birth.";
      if (!value(formData.personal.gender)) return "Select your gender.";
      if (!value(formData.personal.mobile)) return "Enter your mobile number.";
      if (!isValidMobile(normalizeMobile(value(formData.personal.mobile)))) {
        return "Enter a valid mobile number. India: 10 digits starting with 6–9. Other countries: include + and country code.";
      }
      const email = value(formData.personal.email);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "Enter a valid email address, for example name@email.com.";
      if (!value(formData.personal.panNumber)) return "Enter your PAN number.";
      if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(value(formData.personal.panNumber).toUpperCase())) return "Enter a valid PAN number, for example ABCDE1234F.";
      if (!value(formData.personal.aadhaarNumber)) return "Enter your Aadhaar number.";
      if (!/^\d{12}$/.test(value(formData.personal.aadhaarNumber))) return "Enter a 12-digit Aadhaar number.";
    }
    if (currentStep === 1) {
      if (value(formData.address.currentAddress).length < 5) return "Enter your current address.";
      if (!value(formData.address.city)) return "Enter your city.";
      if (!value(formData.address.state)) return "Enter your state.";
      if (!value(formData.address.pincode)) return "Enter your pincode.";
      if (!/^\d{6}$/.test(value(formData.address.pincode))) return "Enter a 6-digit pincode.";
      if (!value(formData.address.occupation)) return "Enter your occupation.";
      if (!value(formData.address.annualIncome)) return "Enter your annual income.";
    }
    if (currentStep === 2) {
      if (!value(formData.unitPreference.preferredConfiguration)) return "Select a preferred configuration.";
      if (!value(formData.unitPreference.budgetRange)) return "Enter your budget range.";
    }
    if (currentStep === 3) {
      if (!value(formData.bankDetails.bankName)) return "Enter your bank name.";
      if (!value(formData.bankDetails.accountHolderName)) return "Enter the account holder name.";
      if (!value(formData.bankDetails.chequeNumber)) return "Enter the cheque number.";
    }
    return null;
  };

  const handleNext = async () => {
    const missing = stepError();
    if (missing) {
      addToast({ type: "error", title: "Missing details", message: missing });
      return;
    }
    if (currentStep === DOCUMENTS_STEP) {
      const missing = getMissingRequiredDocs();
      if (missing.length > 0) {
        addToast({
          type: "error",
          title: "Documents required",
          message: `Please upload: ${formatMissingDocumentLabels(missing)}`,
        });
        return;
      }
      setCurrentStep(REVIEW_STEP);
      return;
    }

    if (currentStep === REVIEW_STEP) {
      const missing = getMissingRequiredDocs();
      if (missing.length > 0) {
        addToast({
          type: "error",
          title: "Documents required",
          message: `Please upload: ${formatMissingDocumentLabels(missing)}`,
        });
        setCurrentStep(DOCUMENTS_STEP);
        return;
      }
      await saveStep(true);
      return;
    }

    const ok = await saveStep(false);
    if (ok) setCurrentStep((s) => s + 1);
  };

  const handlePrevious = () => setCurrentStep((s) => Math.max(0, s - 1));

  if (isLoading) {
    return (
      <div className="space-y-6">
        <LoadingSkeleton rows={5} />
      </div>
    );
  }

  if (!eoi) {
    return (
      <div className="space-y-6">
        <EmptyState title="No EOI Found" description="You need an active invitation to submit an EOI." />
      </div>
    );
  }

  if (eoi.filledBy === "CP") {
    return (
      <div className="space-y-6">
        <EmptyState
          title="EOI handled by your channel partner"
          description="This EOI was submitted by your channel partner with documents for admin review. Contact them for updates."
          actionLabel="View My EOI"
          onAction={() => router.push(customerPath("/customer/my-eoi", eoiId))}
        />
      </div>
    );
  }

  const editable = ["PENDING_SUBMISSION", "DRAFT", "CORRECTION_REQUESTED"].includes(eoi.status);
  const booked = (eoi.lead as { journeyStatus?: string } | undefined)?.journeyStatus === "BOOKED";

  if (!editable) {
    const closedCopy = booked
      ? { title: "EOI Booked", description: "This EOI has been booked. Track the booking in My EOI." }
      : eoi.status === "APPROVED"
        ? { title: "EOI Approved", description: "This EOI has been approved. Track progress in My EOI." }
        : eoi.status === "REJECTED"
          ? { title: "EOI Rejected", description: "This EOI was rejected. Open My EOI to see the review notes." }
          : { title: "EOI Already Submitted", description: "Your EOI has been submitted and is being processed. Track progress in My EOI." };
    return (
      <div className="space-y-6">
        <EmptyState
          title={closedCopy.title}
          description={closedCopy.description}
          actionLabel="View My EOI"
          onAction={() => router.push(customerPath("/customer/my-eoi", eoiId))}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Expression of Interest"
        description={`${eoi.project?.name} — Complete all steps to submit`}
      />

      <MultiStepForm
        steps={STEPS}
        currentStep={currentStep}
        onNext={handleNext}
        onPrevious={currentStep > 0 ? handlePrevious : undefined}
        onSaveDraft={async () => {
          const ok = await saveStep(false);
          if (ok) addToast({ type: "success", title: "Draft saved", message: "Your EOI details have been saved." });
        }}
        isLastStep={currentStep === REVIEW_STEP}
        loading={saving}
      >
        {currentStep === 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Full Name" value={formData.personal.fullName || ""} onChange={(e) => updateField("personal", "fullName", e.target.value)} required />
            <Input label="Date of Birth" type="date" value={formData.personal.dob || ""} onChange={(e) => updateField("personal", "dob", e.target.value)} required />
            <Select label="Gender" value={formData.personal.gender || ""} onChange={(e) => updateField("personal", "gender", e.target.value)} options={[
              { value: "", label: "Select gender" },
              { value: "MALE", label: "Male" },
              { value: "FEMALE", label: "Female" },
              { value: "OTHER", label: "Other" },
            ]} />
            <Input label="Mobile" value={formData.personal.mobile || ""} onChange={(e) => updateField("personal", "mobile", e.target.value)} required />
            <Input label="Email (optional)" type="email" value={formData.personal.email || ""} onChange={(e) => updateField("personal", "email", e.target.value)} />
            <Input label="PAN Number" value={formData.personal.panNumber || ""} onChange={(e) => updateField("personal", "panNumber", e.target.value.toUpperCase())} placeholder="ABCDE1234F" required />
            <Input label="Aadhaar Number" value={formData.personal.aadhaarNumber || ""} onChange={(e) => updateField("personal", "aadhaarNumber", e.target.value)} maxLength={12} required />
          </div>
        )}

        {currentStep === 1 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <Textarea label="Current Address" value={formData.address.currentAddress || ""} onChange={(e) => updateField("address", "currentAddress", e.target.value)} required />
            </div>
            <Input label="City" value={formData.address.city || ""} onChange={(e) => updateField("address", "city", e.target.value)} required />
            <Input label="State" value={formData.address.state || ""} onChange={(e) => updateField("address", "state", e.target.value)} required />
            <Input label="Pincode" value={formData.address.pincode || ""} onChange={(e) => updateField("address", "pincode", e.target.value)} maxLength={6} required />
            <Input label="Occupation" value={formData.address.occupation || ""} onChange={(e) => updateField("address", "occupation", e.target.value)} required />
            <Input label="Company Name" value={formData.address.companyName || ""} onChange={(e) => updateField("address", "companyName", e.target.value)} />
            <Input label="Annual Income" value={formData.address.annualIncome || ""} onChange={(e) => updateField("address", "annualIncome", e.target.value)} required />
          </div>
        )}

        {currentStep === 2 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Select label="Preferred Configuration" value={formData.unitPreference.preferredConfiguration || ""} onChange={(e) => updateField("unitPreference", "preferredConfiguration", e.target.value)} options={[
              { value: "", label: "Select configuration" },
              ...unitOptions,
            ]} />
            <Input label="Preferred Tower" value={formData.unitPreference.preferredTower || ""} onChange={(e) => updateField("unitPreference", "preferredTower", e.target.value)} />
            <Select label="Budget Range" value={formData.unitPreference.budgetRange || ""} onChange={(e) => updateField("unitPreference", "budgetRange", e.target.value)} options={[
              { value: "", label: "Select budget" },
              ...budgetOptions,
            ]} />
            <div className="sm:col-span-2">
              <Textarea label="Additional Notes" value={formData.unitPreference.additionalNotes || ""} onChange={(e) => updateField("unitPreference", "additionalNotes", e.target.value)} />
            </div>
          </div>
        )}

        {currentStep === 3 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Bank Name" value={formData.bankDetails.bankName || ""} onChange={(e) => updateField("bankDetails", "bankName", e.target.value)} required />
            <Input label="Account Holder Name" value={formData.bankDetails.accountHolderName || ""} onChange={(e) => updateField("bankDetails", "accountHolderName", e.target.value)} required />
            <Input label="Cheque Number" value={formData.bankDetails.chequeNumber || ""} onChange={(e) => updateField("bankDetails", "chequeNumber", e.target.value)} required />
            <p className="sm:col-span-2 text-xs text-muted-foreground">
              Upload your cancelled cheque image in the next step.
            </p>
          </div>
        )}

        {currentStep === DOCUMENTS_STEP && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Upload all required documents now. You can replace them later from the Documents section if your EOI needs corrections.
            </p>
            <CustomerDocumentUploads
              eoiId={eoiId}
              eoiStatus={eoi.status}
              documents={documents}
              requiredTypes={requiredDocTypes}
              compact
            />
          </div>
        )}

        {currentStep === REVIEW_STEP && (
          <div className="space-y-6 text-sm">
            {(["personal", "address", "unitPreference", "bankDetails"] as const).map((section) => (
              <div key={section}>
                <h3 className="font-semibold text-foreground capitalize mb-2">
                  {section === "unitPreference" ? "Unit Preference" : section === "bankDetails" ? "Bank Details" : section}
                </h3>
                <div className="rounded-lg bg-blue-50 p-4 grid grid-cols-2 gap-2">
                  {Object.entries(formData[section]).map(([key, value]) => (
                    typeof value === "string" && value.trim() ? (
                      <div key={key}>
                        <span className="text-muted-foreground capitalize">{key.replace(/([A-Z])/g, " $1")}: </span>
                        <span className="text-foreground">{value}</span>
                      </div>
                    ) : null
                  ))}
                </div>
              </div>
            ))}
            <div>
              <h3 className="font-semibold text-foreground mb-2">Documents</h3>
              <div className="rounded-lg bg-blue-50 p-4 space-y-1">
                {requiredDocTypes.map((type) => {
                  const doc = documents.find((d) => d.type === type);
                  return (
                    <p key={type} className={doc ? "text-foreground" : "text-red-600"}>
                      {doc ? "✓" : "✗"} {type === "PAN" ? "PAN Card" : type === "AADHAAR" ? "Aadhaar Card" : "EOI Cheque"}
                      {doc ? ` — ${doc.fileName}` : " — not uploaded"}
                    </p>
                  );
                })}
              </div>
            </div>
            <p className="text-muted-foreground">
              By submitting, you confirm all details and documents are accurate.
            </p>
          </div>
        )}
      </MultiStepForm>
    </div>
  );
}

export default function CustomerEOIPage() {
  return (
    <Suspense fallback={<LoadingSkeleton rows={5} />}>
      <CustomerEOIContent />
    </Suspense>
  );
}
