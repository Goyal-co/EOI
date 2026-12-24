import type { Prisma } from "@goyal/db";

const EOI_STATUSES = [
  "PENDING_SUBMISSION",
  "DRAFT",
  "SUBMITTED",
  "UNDER_REVIEW",
  "APPROVED",
  "REJECTED",
  "CORRECTION_REQUESTED",
  "CLOSED",
] as const;

export type AdminEoiFilterParams = {
  status?: string | null;
  cpId?: string | null;
  projectId?: string | null;
  cheque?: string | null;
  q?: string | null;
};

export function adminEoiWhere(params: AdminEoiFilterParams): Prisma.EOIWhereInput {
  const status = params.status && (EOI_STATUSES as readonly string[]).includes(params.status) ? params.status : null;
  const q = params.q?.trim();
  const and: Prisma.EOIWhereInput[] = [];

  if (status) and.push({ status: status as never });
  else if (params.status) and.push({ id: "__invalid_status__" });

  if (params.cpId) and.push({ cpId: params.cpId });
  if (params.projectId) and.push({ projectId: params.projectId });
  if (params.cheque === "uploaded") and.push({ chequeUploaded: true });
  if (params.cheque === "missing") {
    and.push({ chequeUploaded: false, status: { in: ["SUBMITTED", "UNDER_REVIEW"] } });
  }
  if (q) {
    and.push({
      OR: [
        { id: q },
        { referenceNumber: { contains: q, mode: "insensitive" } },
        { lead: { customerName: { contains: q, mode: "insensitive" } } },
        { lead: { customerEmail: { contains: q, mode: "insensitive" } } },
        { lead: { customerMobile: { contains: q } } },
        { lead: { leadId: { contains: q, mode: "insensitive" } } },
        { cp: { user: { name: { contains: q, mode: "insensitive" } } } },
        { project: { name: { contains: q, mode: "insensitive" } } },
      ],
    });
  }

  return { AND: and };
}
