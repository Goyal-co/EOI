import { prisma } from "@goyal/db";
import { withPartnerAuth, apiResponse, apiError, requireApprovedCP, withApiRoute } from "@/lib/api";
import { computeGrowth, getPeriodWindows, dateRangeFilter } from "@/lib/analytics/growth";
import { getSystemSettings } from "@/lib/services/system-settings";
import { leadScopeWhere, eoiScopeWhere } from "@/lib/partner-scope";

function dayBound(value: string | null, end: boolean): Date | null {
  if (!value) return null;
  const date = new Date(value.includes("T") ? value : `${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  if (end) date.setHours(23, 59, 59, 999);
  else date.setHours(0, 0, 0, 0);
  return date;
}

export const GET = withApiRoute("partner.analytics.get", async (req: Request) => {
  const { error, session } = await withPartnerAuth();
  if (error) return error;
  const cpError = await requireApprovedCP(session!);
  if (cpError) return cpError;

  const settings = await getSystemSettings();
  if (!settings.permissions.cpCanViewAnalytics) {
    return apiError("Dashboard analytics are turned off for channel partners. Ask admin if you need these numbers.", 403);
  }

  const cpId = session!.user.cpId!;
  const { searchParams } = new URL(req.url);
  const projectId = searchParams.get("projectId")?.trim() || "";
  const fosName = searchParams.get("fosName")?.trim() || "";
  const from = dayBound(searchParams.get("fromDate"), false);
  const to = dayBound(searchParams.get("toDate"), true);
  const createdAt = {
    ...(from ? { gte: from } : {}),
    ...(to ? { lte: to } : {}),
  };
  const scoped = {
    ...(projectId ? { projectId } : {}),
    ...(fosName
      ? {
          AND: [{
            OR: [
              { fosName: { equals: fosName, mode: "insensitive" as const } },
              { teamMember: { name: { equals: fosName, mode: "insensitive" as const } } },
            ],
          }],
        }
      : {}),
    ...(from || to ? { createdAt } : {}),
  };
  const { currentStart, currentEnd, previousStart, previousEnd } = getPeriodWindows();
  const currentRange = {
    gte: from && from > currentStart ? from : currentStart,
    lte: to && to < currentEnd ? to : currentEnd,
  };
  const previousRange = {
    gte: from && from > previousStart ? from : previousStart,
    lte: to && to < previousEnd ? to : previousEnd,
  };
  const cpFilter = { cpId, ...leadScopeWhere(session!), ...scoped };
  const eoiFilter = {
    cpId,
    ...eoiScopeWhere(session!),
    ...(projectId ? { projectId } : {}),
    ...(fosName
      ? {
          lead: {
            ...(eoiScopeWhere(session!).lead || {}),
            AND: [{
              OR: [
                { fosName: { equals: fosName, mode: "insensitive" as const } },
                { teamMember: { name: { equals: fosName, mode: "insensitive" as const } } },
              ],
            }],
          },
        }
      : {}),
    ...(from || to ? { createdAt } : {}),
  };

  const [
    leads,
    totalLeads,
    currentTotalLeads,
    previousTotalLeads,
    currentConfirmationPending,
    previousConfirmationPending,
    currentDraftLeads,
    previousDraftLeads,
    currentCorrectionPending,
    previousCorrectionPending,
    submittedEOIs,
    currentSubmittedEOIs,
    previousSubmittedEOIs,
    approvedEOIs,
    currentApprovedEOIs,
    previousApprovedEOIs,
    rejectedEOIs,
    currentRejectedEOIs,
    previousRejectedEOIs,
    eoiPendingCustomer,
    currentEoiPendingCustomer,
    previousEoiPendingCustomer,
    confirmationPending,
    currentEoiConfirmationPending,
    previousEoiConfirmationPending,
  ] = await Promise.all([
    prisma.lead.findMany({
      where: cpFilter,
      orderBy: { createdAt: "desc" },
      take: 5,
      select: {
        id: true,
        customerName: true,
        journeyStatus: true,
        confirmationSentAt: true,
      },
    }),
    prisma.lead.count({ where: cpFilter }),
    prisma.lead.count({ where: { ...cpFilter, createdAt: currentRange } }),
    prisma.lead.count({ where: { ...cpFilter, createdAt: previousRange } }),
    prisma.lead.count({ where: { ...cpFilter, journeyStatus: "CONFIRMATION_PENDING", createdAt: currentRange } }),
    prisma.lead.count({ where: { ...cpFilter, journeyStatus: "CONFIRMATION_PENDING", createdAt: previousRange } }),
    prisma.lead.count({ where: { ...cpFilter, journeyStatus: "DRAFT", createdAt: currentRange } }),
    prisma.lead.count({ where: { ...cpFilter, journeyStatus: "DRAFT", createdAt: previousRange } }),
    prisma.lead.count({ where: { ...cpFilter, journeyStatus: "CORRECTION_PENDING", createdAt: currentRange } }),
    prisma.lead.count({ where: { ...cpFilter, journeyStatus: "CORRECTION_PENDING", createdAt: previousRange } }),
    prisma.eOI.count({
      where: { ...eoiFilter, status: { in: ["SUBMITTED", "UNDER_REVIEW"] } },
    }),
    prisma.eOI.count({
      where: { ...eoiFilter, submittedAt: currentRange, status: { in: ["SUBMITTED", "UNDER_REVIEW"] } },
    }),
    prisma.eOI.count({
      where: { ...eoiFilter, submittedAt: previousRange, status: { in: ["SUBMITTED", "UNDER_REVIEW"] } },
    }),
    prisma.eOI.count({ where: { ...eoiFilter, status: "APPROVED" } }),
    prisma.eOI.count({ where: { ...eoiFilter, status: "APPROVED", approvedAt: currentRange } }),
    prisma.eOI.count({ where: { ...eoiFilter, status: "APPROVED", approvedAt: previousRange } }),
    prisma.eOI.count({ where: { ...eoiFilter, status: "REJECTED" } }),
    prisma.eOI.count({ where: { ...eoiFilter, status: "REJECTED", updatedAt: currentRange } }),
    prisma.eOI.count({ where: { ...eoiFilter, status: "REJECTED", updatedAt: previousRange } }),
    prisma.eOI.count({
      where: {
        ...eoiFilter,
        status: { in: ["DRAFT", "PENDING_SUBMISSION", "CORRECTION_REQUESTED"] },
      },
    }),
    prisma.eOI.count({
      where: {
        ...eoiFilter,
        status: { in: ["DRAFT", "PENDING_SUBMISSION", "CORRECTION_REQUESTED"] },
        updatedAt: currentRange,
      },
    }),
    prisma.eOI.count({
      where: {
        ...eoiFilter,
        status: { in: ["DRAFT", "PENDING_SUBMISSION", "CORRECTION_REQUESTED"] },
        updatedAt: previousRange,
      },
    }),
    prisma.lead.count({
      where: { ...cpFilter, intentType: "EOI", journeyStatus: "CONFIRMATION_PENDING" },
    }),
    prisma.lead.count({
      where: { ...cpFilter, intentType: "EOI", journeyStatus: "CONFIRMATION_PENDING", createdAt: currentRange },
    }),
    prisma.lead.count({
      where: { ...cpFilter, intentType: "EOI", journeyStatus: "CONFIRMATION_PENDING", createdAt: previousRange },
    }),
  ]);

  const journeyCounts = await prisma.lead.groupBy({
    by: ["journeyStatus"],
    where: cpFilter,
    _count: { _all: true },
  });
  const journeyMap = Object.fromEntries(
    journeyCounts.map((row) => [row.journeyStatus, row._count._all])
  );

  return apiResponse({
    totalLeads: { value: totalLeads, growth: computeGrowth(currentTotalLeads, previousTotalLeads) },
    eoiPendingCustomer: {
      value: eoiPendingCustomer,
      growth: computeGrowth(currentEoiPendingCustomer, previousEoiPendingCustomer),
    },
    confirmationPending: {
      value: confirmationPending,
      growth: computeGrowth(currentEoiConfirmationPending, previousEoiConfirmationPending),
    },
    submittedEOIs: {
      value: submittedEOIs,
      growth: computeGrowth(currentSubmittedEOIs, previousSubmittedEOIs),
    },
    approvedEOIs: {
      value: approvedEOIs,
      growth: computeGrowth(currentApprovedEOIs, previousApprovedEOIs),
    },
    rejectedEOIs: {
      value: rejectedEOIs,
      growth: computeGrowth(currentRejectedEOIs, previousRejectedEOIs),
    },
    draft: {
      value: journeyMap.DRAFT || 0,
      growth: computeGrowth(currentDraftLeads, previousDraftLeads),
    },
    correctionPending: {
      value: journeyMap.CORRECTION_PENDING || 0,
      growth: computeGrowth(currentCorrectionPending, previousCorrectionPending),
    },
    journeyCounts: journeyMap,
    recentLeads: leads,
  });
});
