import { z } from "zod";
import { normalizeEmail } from "./email";

export const loginSchema = z.object({
  email: z.preprocess(
    (val) => (typeof val === "string" ? normalizeEmail(val) : val),
    z.string().email("Enter a valid email address, for example name@email.com."),
  ),
  password: z.string().min(6, "Password must be at least 6 characters. Use Forgot Password if you do not remember it."),
});

export const cpRegisterStep1Schema = z.object({
  fullName: z.string().min(2, "Enter your full name (at least 2 characters)."),
  mobile: z.string().regex(/^[6-9]\d{9}$/, "Enter a 10-digit Indian mobile number starting with 6, 7, 8, or 9."),
  email: z.preprocess(
    (val) => (typeof val === "string" ? normalizeEmail(val) : val),
    z.string().email("Enter a valid email address, for example name@email.com."),
  ),
  password: z.string().min(8, "Password must be at least 8 characters."),
  confirmPassword: z.string(),
}).refine((data) => data.password === data.confirmPassword, {
  message: "The two passwords do not match. Enter the same password in both fields.",
  path: ["confirmPassword"],
});

/** Normalize RERA for uniqueness: NFKC, upper, alphanumeric only. */
export function normalizeReraNumber(value: string): string {
  return value.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Full RERA: at least 10 alphanumerics after normalize, with both letters and digits. */
export function isFullReraNumber(value: string): boolean {
  const normalized = normalizeReraNumber(value);
  if (normalized.length < 10) return false;
  return /[A-Z]/.test(normalized) && /[0-9]/.test(normalized);
}

const fullReraNumberSchema = z
  .string()
  .trim()
  .min(1, "Enter the RERA registration number.")
  .refine(isFullReraNumber, "Enter the full RERA registration number, including both letters and digits.");

export const cpRegisterStep2Schema = z.object({
  companyName: z.string().min(2, "Enter the company or individual name."),
  reraNumber: fullReraNumberSchema,
  panNumber: z.string().regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/, "Enter a valid PAN, for example ABCDE1234F."),
  gstNumber: z.string().optional(),
});

export const projectFaqSchema = z.object({
  question: z.string().min(1, "Question is required"),
  answer: z.string().min(1, "Answer is required"),
});

export const projectUnitPreferenceSchema = z.object({
  label: z.string().min(1, "Unit preference label is required"),
  budgetRanges: z.array(z.string().min(1)).min(1, "Add at least one budget range"),
});

export type ProjectUnitPreference = z.infer<typeof projectUnitPreferenceSchema>;

export const projectSchema = z.object({
  name: z.string().min(2, "Project name is required"),
  location: z.string().min(2, "Location is required"),
  locationLink: z
    .union([
      z.literal(""),
      z.string().url("Location link must be a valid URL"),
    ])
    .optional(),
  startingPrice: z.coerce
    .number({ invalid_type_error: "Price per sqft must be a number" })
    .positive("Price per sqft must be positive"),
  possessionDate: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string().min(1)).optional(),
  amenities: z.array(z.string()).optional(),
  faqs: z.array(projectFaqSchema).optional(),
  unitPreferences: z.array(projectUnitPreferenceSchema).optional(),
  eoiStatus: z.enum(["OPEN", "CLOSED"]).default("OPEN"),
  eoiFormFiller: z.enum(["CUSTOMER", "CP"]).default("CUSTOMER"),
  status: z.enum(["ACTIVE", "INACTIVE", "UPCOMING"]).default("ACTIVE"),
});

export const leadCreateSchema = z.object({
  customerName: z.string().min(2, "Enter the customer's full name (at least 2 characters)."),
  mobile: z
    .string()
    .trim()
    .min(1, "Enter the customer mobile number.")
    .max(20, "Enter a valid mobile number. India: 10 digits. Other countries: include + and country code, for example +14155552671.")
    .refine((value) => {
      const digits = value.replace(/\D/g, "");
      if (/^[6-9]\d{9}$/.test(value)) return true;
      if (/^\+[1-9]\d{7,14}$/.test(value)) return true;
      return digits.length >= 8 && digits.length <= 15;
    }, "Enter a valid mobile number. India: 10 digits starting with 6–9. Other countries: include + and country code, for example +14155552671."),
  email: z.preprocess(
    (val) => (typeof val === "string" ? normalizeEmail(val) : val),
    z.union([
      z.literal(""),
      z.string().email("Enter a valid customer email address, for example name@email.com."),
    ]).optional().default(""),
  ),
  projectId: z.string().min(1, "Select a project before punching this lead."),
  configuration: z.string().optional(),
  fosName: z.string().optional(),
  teamMemberId: z.string().optional(),
  budget: z.string().optional(),
  city: z.string().optional(),
  notes: z.string().optional(),
  sendConfirmation: z.boolean().optional(),
  reactivate: z.boolean().optional(),
  intentType: z.enum(["EOI", "LEAD_ONLY"]).optional(),
  /** CP-filled EOI: attach uploaded file URLs and submit immediately */
  submitAsCpEoi: z.boolean().optional(),
  eoiDocumentUrl: z.string().optional(),
  eoiDocumentFileName: z.string().optional(),
  eoiDocumentMimeType: z.string().optional(),
  eoiDocumentFileSize: z.number().optional(),
  chequeDocumentUrl: z.string().optional(),
  chequeDocumentFileName: z.string().optional(),
  chequeDocumentMimeType: z.string().optional(),
  chequeDocumentFileSize: z.number().optional(),
});

export const eoiPersonalDetailsSchema = z.object({
  fullName: z.string().min(2),
  dob: z.string().min(1),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]),
  mobile: z.string().trim().min(1).max(20),
  email: z.union([z.literal(""), z.string().email()]).optional(),
  panNumber: z.preprocess(
    (val) => (typeof val === "string" ? val.trim().toUpperCase() : val),
    z.string().regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/),
  ),
  aadhaarNumber: z.string().regex(/^\d{12}$/),
});

export const eoiAddressSchema = z.object({
  currentAddress: z.string().min(5),
  city: z.string().min(2),
  state: z.string().min(2),
  pincode: z.string().regex(/^\d{6}$/),
  occupation: z.string().min(2),
  companyName: z.string().optional(),
  annualIncome: z.string().min(1),
});

export const eoiUnitPreferenceSchema = z.object({
  preferredConfiguration: z.string().min(1),
  preferredTower: z.string().optional(),
  budgetRange: z.string().min(1),
  additionalNotes: z.string().optional(),
});

export const eoiBankDetailsSchema = z.object({
  bankName: z.string().min(2),
  accountHolderName: z.string().min(2),
  chequeNumber: z.string().min(1),
});

export const approvalActionSchema = z.object({
  action: z.enum(["APPROVE", "REJECT", "REQUEST_CORRECTION"]),
  reason: z.string().trim().max(2000).optional(),
  remarks: z.string().trim().max(2000).optional(),
}).superRefine((value, ctx) => {
  if (value.action !== "APPROVE" && !value.reason) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["reason"],
      message: value.action === "REJECT" ? "A rejection reason is required" : "Correction details are required",
    });
  }
});

export const customerProfileSchema = z.object({
  fullName: z.string().min(2),
  mobile: z.string().trim().min(1),
  email: z.union([z.literal(""), z.string().email()]).optional(),
  panNumber: z.string().optional(),
});

export const confirmActionSchema = z.object({
  action: z.enum(["accept", "reject"]),
});

export const cpStatusUpdateSchema = z.object({
  status: z.enum(["PENDING", "APPROVED", "BLOCKED"]).optional(),
  projectIds: z.array(z.string()).optional(),
  blockReason: z.string().min(3).optional(),
}).refine(
  (data) => data.status || (data.projectIds && data.projectIds.length > 0),
  { message: "Either status or projectIds must be provided" }
);

export const adminSettingsSchema = z.object({
  profile: z.object({
    name: z.string().optional(),
    phone: z.string().optional(),
    supportEmail: z.string().email().optional(),
  }).optional(),
  notifications: z.object({
    newEoi: z.boolean().optional(),
    cpRegistration: z.boolean().optional(),
    approvalReminders: z.boolean().optional(),
    projectUpdates: z.boolean().optional(),
    announcements: z.boolean().optional(),
    emailDigest: z.string().optional(),
  }).optional(),
  eoiRules: z.object({
    autoReview: z.boolean().optional(),
    requireCheque: z.boolean().optional(),
    minDeposit: z.string().optional(),
    maxPendingDays: z.string().optional(),
    allowCorrections: z.boolean().optional(),
    /** Block other CPs from punching the same phone/email identity. */
    leadPunchBlockingEnabled: z.boolean().optional(),
    /** Cross-CP identity lock window in days (1–90). */
    leadLockDays: z.string().regex(/^\d+$/).optional(),
    /** After lock ends, prior CP cooldown in days (0–90). */
    leadCooldownDays: z.string().regex(/^\d+$/).optional(),
  }).optional(),
  permissions: z.object({
    cpCanViewAnalytics: z.boolean().optional(),
    cpCanExportLeads: z.boolean().optional(),
    customerCanEditEOI: z.boolean().optional(),
    requireAdminApproval: z.boolean().optional(),
    cpConfirmationFlowEnabled: z.boolean().optional(),
  }).optional(),
});

export const partnerSettingsSchema = z.object({
  emailNotifications: z.boolean().optional(),
  inAppNotifications: z.boolean().optional(),
  pushNotifications: z.boolean().optional(),
  eoiUpdates: z.boolean().optional(),
  leadAlerts: z.boolean().optional(),
  profileVisible: z.boolean().optional(),
  shareAnalytics: z.boolean().optional(),
});

export const partnerProfileSchema = z.object({
  name: z.string().min(2, "Enter your full name (at least 2 characters).").optional(),
  mobile: z.string().regex(/^[6-9]\d{9}$/, "Enter a 10-digit Indian mobile number starting with 6, 7, 8, or 9.").optional(),
  companyName: z.string().optional(),
  reraNumber: fullReraNumberSchema.optional(),
  panNumber: z.union([
    z.literal(""),
    z.string().regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/, "Enter a valid PAN, for example ABCDE1234F."),
  ]).optional(),
  gstNumber: z.string().optional(),
  officeAddress: z.string().optional(),
  city: z.string().optional(),
});

export const PROJECT_BANNER_WIDTH = 1920;
export const PROJECT_BANNER_HEIGHT = 600;
export const PROJECT_LOCATION_WIDTH = 1920;
export const PROJECT_LOCATION_HEIGHT = 1080;
export const PARTNER_PROMO_WIDTH = 1920;
export const PARTNER_PROMO_HEIGHT = 480;
export const PARTNER_PROMO_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const PARTNER_PROMO_VIDEO_MAX_BYTES = 25 * 1024 * 1024;

/** Same-origin /api/files/… paths or absolute blob/S3 URLs after upload. */
export const storedFileUrlSchema = z
  .string()
  .min(1, "The uploaded file link is missing. Upload the document again.")
  .refine(
    (value) =>
      value.startsWith("/api/files/")
      || value.startsWith("https://")
      || value.startsWith("http://"),
    { message: "The uploaded file link is not valid. Upload the document again." },
  );

export const projectAssetSchema = z
  .object({
    type: z.enum(["BROCHURE", "COST_SHEET", "FLOOR_PLAN", "GALLERY", "BANNER", "CREATIVE", "WALKTHROUGH", "LOCATION"]),
    fileName: z.string().min(1),
    fileUrl: storedFileUrlSchema,
    fileSize: z.number().optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === "BANNER") {
      if (data.width !== PROJECT_BANNER_WIDTH || data.height !== PROJECT_BANNER_HEIGHT) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Banner must be exactly ${PROJECT_BANNER_WIDTH}×${PROJECT_BANNER_HEIGHT}px`,
        });
      }
    }
    if (data.type === "LOCATION") {
      if (data.width !== PROJECT_LOCATION_WIDTH || data.height !== PROJECT_LOCATION_HEIGHT) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Location image must be exactly ${PROJECT_LOCATION_WIDTH}×${PROJECT_LOCATION_HEIGHT}px`,
        });
      }
    }
  });

export const leadPatchSchema = z.object({
  siteVisitStatus: z.enum(["NOT_SCHEDULED", "SCHEDULED", "COMPLETED", "CANCELLED"], {
    errorMap: () => ({ message: "Choose a valid site visit status, then save again." }),
  }).optional(),
  siteVisitDate: z
    .union([
      z.string().datetime({ message: "Choose a valid site visit date, then save again." }),
      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid site visit date, then save again."),
      z.literal(""),
      z.null(),
    ], { errorMap: () => ({ message: "Choose a valid site visit date, then save again." }) })
    .optional(),
  email: z.preprocess(
    (val) => (typeof val === "string" ? normalizeEmail(val) : val),
    z.union([
      z.literal(""),
      z.string().email("Enter a valid customer email address, for example name@email.com."),
    ]).optional(),
  ),
  mobile: z
    .string()
    .trim()
    .min(1, "Enter the customer mobile number.")
    .max(20, "Enter a valid mobile number. India: 10 digits. Other countries: include + and country code, for example +14155552671.")
    .refine((value) => {
      const digits = value.replace(/\D/g, "");
      if (/^[6-9]\d{9}$/.test(value)) return true;
      if (/^\+[1-9]\d{7,14}$/.test(value)) return true;
      return digits.length >= 8 && digits.length <= 15;
    }, "Enter a valid mobile number. India: 10 digits starting with 6–9. Other countries: include + and country code, for example +14155552671.")
    .optional(),
}).refine(
  (data) =>
    data.siteVisitStatus !== undefined
    || data.siteVisitDate !== undefined
    || data.email !== undefined
    || data.mobile !== undefined,
  { message: "Change the email, mobile, or site visit, then save again." },
);

export const forgotPasswordSchema = z.object({
  email: z.string().email("Enter a valid email address, for example name@email.com."),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(1, "This reset link is missing or incomplete. Request a new reset email and open the latest link."),
  password: z.string().min(8, "Password must be at least 8 characters."),
  confirmPassword: z.string().min(8, "Confirm the new password."),
}).refine((d) => d.password === d.confirmPassword, { message: "The two passwords do not match. Enter the same password in both fields.", path: ["confirmPassword"] });

export const adminUserCreateSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(8),
  role: z.enum(["ADMIN", "CP_MANAGER"]).optional(),
});

export const emailTemplatePatchSchema = z.object({
  type: z.string().min(1),
  subject: z.string().min(1),
  body: z.string().min(1),
});

export const projectEoiRuleSchema = z.object({
  minBudget: z.coerce.number().positive().optional(),
  requiredDocuments: z.array(z.string()).optional(),
});

export const adminProjectPatchSchema = projectSchema.partial();

export const customerEoiStepSchema = z.object({
  step: z.enum(["personal", "address", "unitPreference", "bankDetails", "documents", "review"]),
  data: z.record(z.unknown()),
  submit: z.boolean().optional(),
});

export const notificationMarkReadSchema = z.object({
  ids: z.array(z.string()).optional(),
  markAll: z.boolean().optional(),
});

export const documentUploadSchema = z.object({
  type: z.enum([
    "CHEQUE", "PAN", "AADHAAR", "EOI_DOCUMENT", "RERA_CERT", "GST_CERT", "VISITING_CARD",
    "BROCHURE", "COST_SHEET", "FLOOR_PLAN", "BANNER", "GALLERY", "CREATIVE", "WALKTHROUGH", "LOCATION",
  ]),
  fileName: z.string().min(1),
  fileUrl: storedFileUrlSchema,
  fileSize: z.number().optional(),
  mimeType: z.string().optional(),
  eoiId: z.string().optional(),
});

export const partnerEoiDocumentSchema = z.object({
  type: z.enum(["EOI_DOCUMENT", "CHEQUE"], {
    errorMap: () => ({ message: "Choose the EOI document or the cancelled cheque." }),
  }),
  fileName: z.string().min(1, "The uploaded file name is missing. Upload the document again."),
  fileUrl: storedFileUrlSchema,
  fileSize: z.number().optional(),
  mimeType: z.string().optional(),
});

export const cpTeamMemberCreateSchema = z.object({
  name: z.string().min(2, "Enter the team member's full name (at least 2 characters)."),
  email: z.string().email("Enter a valid email address, for example name@email.com.").optional().or(z.literal("")),
  mobile: z.string().regex(/^[6-9]\d{9}$/, "Enter a 10-digit Indian mobile number starting with 6, 7, 8, or 9.").optional().or(z.literal("")),
  role: z.string().optional(),
  jobRole: z.enum(["SALES_EXECUTIVE", "TEAM_LEADER"], {
    errorMap: () => ({ message: "Choose Sales Executive or Team Leader, then save again." }),
  }).default("SALES_EXECUTIVE"),
  teamLeaderId: z.string().optional().nullable(),
  memberIds: z.array(z.string()).optional(),
});

export const cpTeamMemberUpdateSchema = cpTeamMemberCreateSchema.partial().extend({
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
});

export const announcementAudienceSchema = z.enum([
  "ALL",
  "ADMINS",
  "CHANNEL_PARTNERS",
  "CUSTOMERS",
  "PROJECT_CPS",
  "PROJECT_CUSTOMERS",
]);

export const announcementChannelSchema = z.enum(["IN_APP", "EMAIL"]);

export const announcementBaseSchema = z.object({
  title: z.string().min(2, "Title is required"),
  body: z.string().min(1, "Body is required"),
  audience: announcementAudienceSchema,
  channels: z.array(announcementChannelSchema).min(1, "Select at least one delivery channel"),
  projectId: z.string().optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).default("MEDIUM"),
  scheduledAt: z.string().datetime().optional().nullable(),
  expiresAt: z.string().datetime().optional().nullable(),
});

export const announcementCreateSchema = announcementBaseSchema.superRefine((data, ctx) => {
  if (
    (data.audience === "PROJECT_CPS" || data.audience === "PROJECT_CUSTOMERS")
    && !data.projectId
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Project is required for project-scoped audiences",
      path: ["projectId"],
    });
  }
});

export const announcementUpdateSchema = announcementBaseSchema.partial();

export const announcementAttachmentSchema = z.object({
  fileName: z.string().min(1),
  fileUrl: storedFileUrlSchema,
  mimeType: z.string().optional(),
  fileSize: z.number().optional(),
  kind: z.enum(["image", "video", "document"]),
});

const optionalDurationLabel = z.preprocess(
  (v) => (typeof v === "string" && !v.trim() ? null : v),
  z
    .string()
    .trim()
    .regex(/^\d{1,2}:\d{2}$/, "Use MM:SS format (e.g. 04:30)")
    .optional()
    .nullable(),
);

const optionalStoredUrl = z.preprocess(
  (v) => (typeof v === "string" && !v.trim() ? null : v),
  storedFileUrlSchema.optional().nullable(),
);

export const portalGuideVideoCreateSchema = z.object({
  title: z.string().trim().min(2, "Title is required").max(200),
  description: z.preprocess(
    (v) => (typeof v === "string" && !v.trim() ? null : v),
    z.string().trim().max(2000).optional().nullable(),
  ),
  videoUrl: storedFileUrlSchema,
  thumbnailUrl: optionalStoredUrl,
  durationLabel: optionalDurationLabel,
  durationSec: z.number().int().nonnegative().optional().nullable(),
  featured: z.boolean().optional().default(false),
  sortOrder: z.number().int().optional().default(0),
  active: z.boolean().optional().default(true),
});

export const portalGuideVideoUpdateSchema = portalGuideVideoCreateSchema.partial().extend({
  videoUrl: storedFileUrlSchema.optional(),
});

const optionalHttpUrl = z.preprocess(
  (v) => (typeof v === "string" && !v.trim() ? null : v),
  z
    .string()
    .url("Invalid link URL")
    .refine(
      (u) => u.startsWith("https://") || u.startsWith("http://"),
      { message: "Link must start with http:// or https://" },
    )
    .optional()
    .nullable(),
);

const optionalDateTime = z.preprocess(
  (v) => (typeof v === "string" && !v.trim() ? null : v),
  z.string().datetime().optional().nullable(),
);

const partnerPromotionFields = {
  title: z.string().trim().min(2, "Title is required").max(200),
  mediaUrl: storedFileUrlSchema,
  mediaKind: z.enum(["IMAGE", "GIF", "VIDEO"]),
  linkUrl: optionalHttpUrl,
  sortOrder: z.number().int().optional().default(0),
  active: z.boolean().optional().default(true),
  startsAt: optionalDateTime,
  endsAt: optionalDateTime,
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
};

function refinePartnerPromotion(
  data: {
    mediaKind?: "IMAGE" | "GIF" | "VIDEO";
    width?: number;
    height?: number;
    startsAt?: string | null;
    endsAt?: string | null;
  },
  ctx: z.RefinementCtx,
  requireMediaKind: boolean,
) {
  if (requireMediaKind || data.mediaKind === "IMAGE" || data.mediaKind === "GIF") {
    if (data.mediaKind === "IMAGE" || data.mediaKind === "GIF") {
      if (data.width !== PARTNER_PROMO_WIDTH || data.height !== PARTNER_PROMO_HEIGHT) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Promotion creative must be exactly ${PARTNER_PROMO_WIDTH}×${PARTNER_PROMO_HEIGHT}px`,
        });
      }
    }
  }
  if (data.startsAt && data.endsAt && new Date(data.startsAt) > new Date(data.endsAt)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "endsAt must be after startsAt",
    });
  }
}

export const partnerPromotionCreateSchema = z
  .object(partnerPromotionFields)
  .superRefine((data, ctx) => refinePartnerPromotion(data, ctx, true));

export const partnerPromotionUpdateSchema = z
  .object({
    title: partnerPromotionFields.title.optional(),
    mediaUrl: storedFileUrlSchema.optional(),
    mediaKind: z.enum(["IMAGE", "GIF", "VIDEO"]).optional(),
    linkUrl: optionalHttpUrl,
    sortOrder: z.number().int().optional(),
    active: z.boolean().optional(),
    startsAt: optionalDateTime,
    endsAt: optionalDateTime,
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
  })
  .superRefine((data, ctx) => refinePartnerPromotion(data, ctx, false));

export const supportTicketCategorySchema = z.enum([
  "PORTAL_LOGIN",
  "LEAD_EOI",
  "PROJECT_INFO",
  "COMMISSION",
  "OTHER",
], {
  errorMap: () => ({ message: "Choose a ticket category, then submit again." }),
});

const supportMessageBodySchema = z
  .string()
  .trim()
  .min(1, "Enter a message, then send again.")
  .max(4000)
  .transform((v) => v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ""));

const supportAttachmentUrlSchema = z.preprocess(
  (v) => (typeof v === "string" && !v.trim() ? null : v),
  storedFileUrlSchema
    .refine((u) => u.startsWith("/api/files/") || u.startsWith("https://"), {
      message: "The attached file link is not valid. Upload the photo again, then send the ticket.",
    })
    .optional()
    .nullable(),
);

export const supportTicketCreateSchema = z
  .object({
    category: supportTicketCategorySchema,
    message: z
      .string()
      .max(4000)
      .optional()
      .nullable()
      .transform((v) => (v || "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim()),
    projectId: z.string().optional().nullable(),
    // Client priority is ignored server-side (defaults to MEDIUM).
    priority: z.enum(["LOW", "MEDIUM", "HIGH"]).optional(),
    attachmentUrl: supportAttachmentUrlSchema,
    attachmentName: z.string().max(255).optional().nullable(),
    attachmentSize: z.number().int().positive().max(100 * 1024 * 1024).optional().nullable(),
  })
  .superRefine((data, ctx) => {
    if (!data.message && !data.attachmentUrl) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Enter a message or attach a photo, then submit the ticket.",
        path: ["message"],
      });
    }
  });

export const supportMessageCreateSchema = z
  .object({
    body: z
      .string()
      .max(4000)
      .optional()
      .nullable()
      .transform((v) => (v || "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim()),
    /** Only same-origin stored uploads — never arbitrary external URLs. */
    attachmentUrl: supportAttachmentUrlSchema,
    attachmentName: z.string().max(255).optional().nullable(),
    attachmentSize: z.number().int().positive().max(100 * 1024 * 1024).optional().nullable(),
  })
  .superRefine((data, ctx) => {
    if (!data.body && !data.attachmentUrl) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Enter a message or attach a photo, then send again.",
        path: ["body"],
      });
    }
  });

export const supportNoteCreateSchema = z.object({
  body: supportMessageBodySchema,
});

export const supportTicketUpdateSchema = z.object({
  status: z.enum(["OPEN", "IN_PROGRESS", "RESOLVED"]).optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH"]).optional(),
  /** Pass `"self"` to assign the current admin. */
  assignedAdminId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type PortalGuideVideoCreateInput = z.infer<typeof portalGuideVideoCreateSchema>;
export type PortalGuideVideoUpdateInput = z.infer<typeof portalGuideVideoUpdateSchema>;
export type PartnerPromotionCreateInput = z.infer<typeof partnerPromotionCreateSchema>;
export type PartnerPromotionUpdateInput = z.infer<typeof partnerPromotionUpdateSchema>;
export type SupportTicketCreateInput = z.infer<typeof supportTicketCreateSchema>;
export type SupportMessageCreateInput = z.infer<typeof supportMessageCreateSchema>;
export type SupportTicketUpdateInput = z.infer<typeof supportTicketUpdateSchema>;
export type CPRegisterStep1 = z.infer<typeof cpRegisterStep1Schema>;
export type CPRegisterStep2 = z.infer<typeof cpRegisterStep2Schema>;
export type ProjectInput = z.infer<typeof projectSchema>;
export type LeadCreateInput = z.infer<typeof leadCreateSchema>;
export type EOIPersonalDetails = z.infer<typeof eoiPersonalDetailsSchema>;
export type EOIAddress = z.infer<typeof eoiAddressSchema>;
export type EOIUnitPreference = z.infer<typeof eoiUnitPreferenceSchema>;
export type EOIBankDetails = z.infer<typeof eoiBankDetailsSchema>;
export type ApprovalActionInput = z.infer<typeof approvalActionSchema>;
