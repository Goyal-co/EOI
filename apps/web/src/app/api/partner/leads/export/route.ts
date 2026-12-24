import { prisma } from "@goyal/db";
import { withPartnerAuth, apiError, requireApprovedCP, requirePartnerOwner, withApiRoute } from "@/lib/api";
import { getSystemSettings } from "@/lib/services/system-settings";
import { leadScopeWhere } from "@/lib/partner-scope";

import { escapeCsv } from "@/lib/csv";

export const GET = withApiRoute("partner.leads.export.get", async (req: Request) => {
  const { error, session } = await withPartnerAuth();
  if (error) return error;
  const cpError = await requireApprovedCP(session!);
  if (cpError) return cpError;

  const ownerError = await requirePartnerOwner(session!);
  if (ownerError) return ownerError;

  const settings = await getSystemSettings();
  if (!settings.permissions.cpCanExportLeads) {
    return apiError("Lead export is turned off for channel partners. Ask admin if you need a CSV export.", 403);
  }

  const cpId = session!.user.cpId!;
  const { searchParams } = new URL(req.url);
  const projectId = searchParams.get("projectId");
  const status = searchParams.get("status");
  const intentType = searchParams.get("intentType");
  const search = searchParams.get("search")?.trim();
  const fromDate = searchParams.get("fromDate");
  const toDate = searchParams.get("toDate");
  const team = searchParams.get("team")?.trim() || searchParams.get("fosName")?.trim();
  const createdAtFilter: { gte?: Date; lte?: Date } = {};
  if (fromDate) {
    const from = new Date(fromDate.includes("T") ? fromDate : `${fromDate}T00:00:00`);
    if (!Number.isNaN(from.getTime())) {
      from.setHours(0, 0, 0, 0);
      createdAtFilter.gte = from;
    }
  }
  if (toDate) {
    const to = new Date(toDate.includes("T") ? toDate : `${toDate}T00:00:00`);
    if (!Number.isNaN(to.getTime())) {
      to.setHours(23, 59, 59, 999);
      createdAtFilter.lte = to;
    }
  }
  const knownStatuses = ["CONFIRMATION_PENDING", "DRAFT", "SUBMITTED", "APPROVED", "BOOKED", "REJECTED", "CORRECTION_PENDING", "LEAD_CONFIRMED"];
  const leads = await prisma.lead.findMany({
    where: {
      cpId,
      ...leadScopeWhere(session!),
      ...(projectId ? { projectId } : {}),
      ...(status === "ACTIVE" || status === "PUNCHED"
        ? { journeyStatus: { in: ["ACTIVE", "DRAFT"] as never } }
        : status && knownStatuses.includes(status)
          ? { journeyStatus: status as never }
          : status
            ? { id: "__invalid_status__" }
            : {}),
      ...(intentType === "EOI" || intentType === "LEAD_ONLY" ? { intentType } : {}),
      ...(Object.keys(createdAtFilter).length ? { createdAt: createdAtFilter } : {}),
      ...(search || team
        ? {
            AND: [
              ...(search
                ? [{
                    OR: [
                      { customerName: { contains: search, mode: "insensitive" as const } },
                      { customerEmail: { contains: search, mode: "insensitive" as const } },
                      { customerMobile: { contains: search } },
                      { leadId: { contains: search, mode: "insensitive" as const } },
                    ],
                  }]
                : []),
              ...(team
                ? [{
                    OR: [
                      { fosName: { equals: team, mode: "insensitive" as const } },
                      { teamMember: { name: { equals: team, mode: "insensitive" as const } } },
                    ],
                  }]
                : []),
            ],
          }
        : {}),
    },
    include: {
      project: { select: { name: true } },
      eoi: { select: { status: true, referenceNumber: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  const headers = ["Customer", "Email", "Mobile", "Project", "Journey Status", "EOI Status", "Reference", "Created"];
  const rows = leads.map((l) => [
    l.customerName,
    l.customerEmail,
    l.customerMobile,
    l.project.name,
    l.journeyStatus === "ACTIVE" || l.journeyStatus === "DRAFT" ? "PUNCHED" : l.journeyStatus,
    l.eoi?.status || "",
    l.eoi?.referenceNumber || "",
    l.createdAt.toISOString(),
  ].map(escapeCsv).join(","));

  const csv = [headers.join(","), ...rows].join("\n");
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="leads-${Date.now()}.csv"`,
    },
  });
});
