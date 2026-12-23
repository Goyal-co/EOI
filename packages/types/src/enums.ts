export const UserRole = {
  ADMIN: "ADMIN",
  CP_MANAGER: "CP_MANAGER",
  CHANNEL_PARTNER: "CHANNEL_PARTNER",
  CP_TEAM_MEMBER: "CP_TEAM_MEMBER",
  CUSTOMER: "CUSTOMER",
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const ADMIN_STAFF_ROLES: UserRole[] = ["ADMIN", "CP_MANAGER"];

export function isAdminStaff(role?: string | null): boolean {
  return role === "ADMIN" || role === "CP_MANAGER";
}

export function isFullAdmin(role?: string | null): boolean {
  return role === "ADMIN";
}

export const UserStatus = {
  ACTIVE: "ACTIVE",
  INACTIVE: "INACTIVE",
  PENDING: "PENDING",
} as const;
export type UserStatus = (typeof UserStatus)[keyof typeof UserStatus];

export const CPStatus = {
  PENDING: "PENDING",
  APPROVED: "APPROVED",
  BLOCKED: "BLOCKED",
} as const;
export type CPStatus = (typeof CPStatus)[keyof typeof CPStatus];

export const ProjectEOIStatus = {
  OPEN: "OPEN",
  CLOSED: "CLOSED",
} as const;
export type ProjectEOIStatus = (typeof ProjectEOIStatus)[keyof typeof ProjectEOIStatus];

export const ProjectStatus = {
  ACTIVE: "ACTIVE",
  INACTIVE: "INACTIVE",
  UPCOMING: "UPCOMING",
} as const;
export type ProjectStatus = (typeof ProjectStatus)[keyof typeof ProjectStatus];

export const CustomerJourneyStatus = {
  ACTIVE: "ACTIVE",
  CONFIRMATION_PENDING: "CONFIRMATION_PENDING",
  DRAFT: "DRAFT",
  SUBMITTED: "SUBMITTED",
  APPROVED: "APPROVED",
  BOOKED: "BOOKED",
  REJECTED: "REJECTED",
  CORRECTION_PENDING: "CORRECTION_PENDING",
  LEAD_CONFIRMED: "LEAD_CONFIRMED",
} as const;
export type CustomerJourneyStatus = (typeof CustomerJourneyStatus)[keyof typeof CustomerJourneyStatus];

export const LeadIntent = {
  EOI: "EOI",
  LEAD_ONLY: "LEAD_ONLY",
} as const;
export type LeadIntent = (typeof LeadIntent)[keyof typeof LeadIntent];

export const ConfirmationStatus = {
  PENDING: "PENDING",
  ACCEPTED: "ACCEPTED",
  REJECTED: "REJECTED",
} as const;
export type ConfirmationStatus = (typeof ConfirmationStatus)[keyof typeof ConfirmationStatus];

export const LeadStatus = {
  LEAD_REGISTERED: "LEAD_REGISTERED",
  CUSTOMER_PENDING: "CUSTOMER_PENDING",
  EOI_SUBMITTED: "EOI_SUBMITTED",
  APPROVED: "APPROVED",
  BOOKED: "BOOKED",
  REJECTED: "REJECTED",
} as const;
export type LeadStatus = (typeof LeadStatus)[keyof typeof LeadStatus];

export const SiteVisitStatus = {
  NOT_SCHEDULED: "NOT_SCHEDULED",
  SCHEDULED: "SCHEDULED",
  COMPLETED: "COMPLETED",
  CANCELLED: "CANCELLED",
} as const;
export type SiteVisitStatus = (typeof SiteVisitStatus)[keyof typeof SiteVisitStatus];

export const EOIStatus = {
  PENDING_SUBMISSION: "PENDING_SUBMISSION",
  DRAFT: "DRAFT",
  SUBMITTED: "SUBMITTED",
  UNDER_REVIEW: "UNDER_REVIEW",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
  CORRECTION_REQUESTED: "CORRECTION_REQUESTED",
  CLOSED: "CLOSED",
} as const;
export type EOIStatus = (typeof EOIStatus)[keyof typeof EOIStatus];

export const DocumentType = {
  CHEQUE: "CHEQUE",
  PAN: "PAN",
  AADHAAR: "AADHAAR",
  EOI_DOCUMENT: "EOI_DOCUMENT",
  RERA_CERT: "RERA_CERT",
  GST_CERT: "GST_CERT",
  VISITING_CARD: "VISITING_CARD",
  BROCHURE: "BROCHURE",
  COST_SHEET: "COST_SHEET",
  FLOOR_PLAN: "FLOOR_PLAN",
  GALLERY: "GALLERY",
  BANNER: "BANNER",
  CREATIVE: "CREATIVE",
  WALKTHROUGH: "WALKTHROUGH",
  LOCATION: "LOCATION",
  SUPPORT_MEDIA: "SUPPORT_MEDIA",
} as const;
export type DocumentType = (typeof DocumentType)[keyof typeof DocumentType];

export const EoiFormFiller = {
  CUSTOMER: "CUSTOMER",
  CP: "CP",
} as const;
export type EoiFormFiller = (typeof EoiFormFiller)[keyof typeof EoiFormFiller];

export const DocumentStatus = {
  PENDING: "PENDING",
  VERIFIED: "VERIFIED",
  REJECTED: "REJECTED",
} as const;
export type DocumentStatus = (typeof DocumentStatus)[keyof typeof DocumentStatus];

export const ApprovalActionType = {
  APPROVE: "APPROVE",
  REJECT: "REJECT",
  REQUEST_CORRECTION: "REQUEST_CORRECTION",
} as const;
export type ApprovalActionType = (typeof ApprovalActionType)[keyof typeof ApprovalActionType];

export const NotificationType = {
  NEW_EOI_SUBMITTED: "NEW_EOI_SUBMITTED",
  APPROVAL_PENDING: "APPROVAL_PENDING",
  CP_REGISTERED: "CP_REGISTERED",
  CORRECTION_REQUESTED: "CORRECTION_REQUESTED",
  PROJECT_STATUS_UPDATED: "PROJECT_STATUS_UPDATED",
  EOI_APPROVED: "EOI_APPROVED",
  EOI_REJECTED: "EOI_REJECTED",
  EOI_INVITATION: "EOI_INVITATION",
  CUSTOMER_SUBMITTED_EOI: "CUSTOMER_SUBMITTED_EOI",
  CP_APPROVED: "CP_APPROVED",
  CUSTOMER_CONFIRMATION: "CUSTOMER_CONFIRMATION",
  CUSTOMER_REJECTED_CP: "CUSTOMER_REJECTED_CP",
  ANNOUNCEMENT: "ANNOUNCEMENT",
  SUPPORT_TICKET_CREATED: "SUPPORT_TICKET_CREATED",
  SUPPORT_MESSAGE: "SUPPORT_MESSAGE",
} as const;
export type NotificationType = (typeof NotificationType)[keyof typeof NotificationType];

export const SupportTicketStatus = {
  OPEN: "OPEN",
  IN_PROGRESS: "IN_PROGRESS",
  RESOLVED: "RESOLVED",
} as const;
export type SupportTicketStatus = (typeof SupportTicketStatus)[keyof typeof SupportTicketStatus];

export const SupportTicketPriority = {
  LOW: "LOW",
  MEDIUM: "MEDIUM",
  HIGH: "HIGH",
} as const;
export type SupportTicketPriority = (typeof SupportTicketPriority)[keyof typeof SupportTicketPriority];

export const SupportTicketCategory = {
  PORTAL_LOGIN: "PORTAL_LOGIN",
  LEAD_EOI: "LEAD_EOI",
  PROJECT_INFO: "PROJECT_INFO",
  COMMISSION: "COMMISSION",
  OTHER: "OTHER",
} as const;
export type SupportTicketCategory = (typeof SupportTicketCategory)[keyof typeof SupportTicketCategory];

export const SUPPORT_CATEGORY_LABELS: Record<SupportTicketCategory, string> = {
  PORTAL_LOGIN: "Portal & Login Help",
  LEAD_EOI: "Lead / EOI Issues",
  PROJECT_INFO: "Project Information",
  COMMISSION: "Commission & Payouts",
  OTHER: "Other Query",
};

export const EOI_TRANSITIONS: Record<EOIStatus, EOIStatus[]> = {
  PENDING_SUBMISSION: ["DRAFT", "SUBMITTED"],
  DRAFT: ["DRAFT", "SUBMITTED"],
  SUBMITTED: ["UNDER_REVIEW", "APPROVED", "REJECTED", "CORRECTION_REQUESTED"],
  UNDER_REVIEW: ["APPROVED", "REJECTED", "CORRECTION_REQUESTED"],
  APPROVED: ["CLOSED"],
  REJECTED: [],
  CORRECTION_REQUESTED: ["DRAFT", "SUBMITTED"],
  CLOSED: [],
};

export function canTransitionEOI(from: EOIStatus, to: EOIStatus): boolean {
  return EOI_TRANSITIONS[from]?.includes(to) ?? false;
}
