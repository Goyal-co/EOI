import { prisma, Prisma } from "@goyal/db";
import { withAuth, apiResponse, withApiRoute, ADMIN_STAFF_ROLES } from "@/lib/api";
import { backfillMissingIdentityHistoryEvents, ensureLeadHasIdentity } from "@/lib/leads/identity";

let orphanBackfill: Promise<void> | null = null;
let lastBackfillAt = 0;
const BACKFILL_INTERVAL_MS = 5 * 60 * 1000;

const JOURNEY_STATUSES = [
  "ACTIVE",
  "CONFIRMATION_PENDING",
  "DRAFT",
  "SUBMITTED",
  "APPROVED",
  "BOOKED",
  "REJECTED",
  "CORRECTION_PENDING",
  "LEAD_CONFIRMED",
] as const;

async function backfillOrphanLeadIdentities() {
  if (!orphanBackfill) {
    orphanBackfill = (async () => {
      const orphans = await prisma.lead.findMany({
        where: { identityId: null },
        select: {
          id: true,
          identityId: true,
          customerMobile: true,
          customerEmail: true,
          leadId: true,
          intentType: true,
          project: { select: { name: true } },
        },
        take: 500,
      });

      for (const lead of orphans) {
        await ensureLeadHasIdentity(lead);
      }
    })().finally(() => {
      orphanBackfill = null;
    });
  }

  await orphanBackfill;
}

/** List canonical lead identities (one row per public Lead ID). */
export const GET = withApiRoute("admin.lead-identities.list", async (req: Request) => {
  const { error } = await withAuth(ADMIN_STAFF_ROLES);
  if (error) return error;

  if (Date.now() - lastBackfillAt > BACKFILL_INTERVAL_MS) {
    lastBackfillAt = Date.now();
    try {
      await backfillOrphanLeadIdentities();
      await backfillMissingIdentityHistoryEvents();
    } catch (backfillError) {
      lastBackfillAt = 0;
      throw backfillError;
    }
  }

  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q")?.trim() || "";
  const projectId = searchParams.get("projectId");
  const cpId = searchParams.get("cpId");
  const intent = searchParams.get("intent");
  const journey = searchParams.get("journey");
  const paginated = searchParams.has("page") || searchParams.has("pageSize");
  const page = Math.max(1, Number(searchParams.get("page") || "1") || 1);
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") || "50") || 50));

  const where: Prisma.LeadIdentityWhereInput = {
      ...(q
        ? {
            OR: [
              { id: q },
              { leadId: { contains: q, mode: "insensitive" } },
              { primaryPhone: { contains: q } },
              { primaryEmail: { contains: q, mode: "insensitive" } },
              {
                leads: {
                  some: {
                    OR: [
                      { id: q },
                      { customerName: { contains: q, mode: "insensitive" } },
                      { customerMobile: { contains: q } },
                      { customerEmail: { contains: q, mode: "insensitive" } },
                    ],
                  },
                },
              },
            ],
          }
        : {}),
      leads: {
        some: {
          ...(projectId ? { projectId } : {}),
          ...(cpId ? { cpId } : {}),
          ...(intent === "EOI" || intent === "LEAD_ONLY" ? { intentType: intent } : {}),
          ...(journey === "ACTIVE" || journey === "PUNCHED"
            ? { journeyStatus: { in: ["ACTIVE", "DRAFT"] as never } }
            : journey && (JOURNEY_STATUSES as readonly string[]).includes(journey)
              ? { journeyStatus: journey as never }
              : journey
                ? { id: "__invalid_status__" }
                : {}),
        },
      },
  };

  const [total, identities] = await Promise.all([
    prisma.leadIdentity.count({ where }),
    prisma.leadIdentity.findMany({
    where,
    include: {
      leads: {
        orderBy: { createdAt: "desc" },
        take: 20,
        select: {
          projectId: true,
          cpId: true,
          customerName: true,
          customerMobile: true,
          customerEmail: true,
          journeyStatus: true,
          leadStatus: true,
          siteVisitStatus: true,
          intentType: true,
          fosName: true,
          teamMember: { select: { name: true } },
          project: { select: { name: true } },
          cp: { select: { user: { select: { name: true } }, companyName: true } },
        },
      },
      _count: { select: { leads: true, events: true } },
    },
    orderBy: { updatedAt: "desc" },
    skip: paginated ? (page - 1) * pageSize : 0,
    take: paginated ? pageSize : 200,
    }),
  ]);

  const items = identities.map((identity) => {
      const latest =
        identity.leads.find((lead) => {
          if (projectId && lead.projectId !== projectId) return false;
          if (cpId && lead.cpId !== cpId) return false;
          if ((intent === "EOI" || intent === "LEAD_ONLY") && lead.intentType !== intent) return false;
          if (journey === "ACTIVE" || journey === "PUNCHED") {
            if (lead.journeyStatus !== "ACTIVE" && lead.journeyStatus !== "DRAFT") return false;
          } else if (journey && (JOURNEY_STATUSES as readonly string[]).includes(journey) && lead.journeyStatus !== journey) return false;
          return true;
        }) || identity.leads[0];
      return {
        id: identity.id,
        leadId: identity.leadId,
        primaryPhone: identity.primaryPhone,
        primaryEmail: identity.primaryEmail,
        customerName: latest?.customerName || "—",
        associationCount: identity._count.leads,
        eventCount: identity._count.events,
        latestProject: latest?.project.name || null,
        latestCp: latest?.cp.user.name || latest?.cp.companyName || null,
        latestTeamMember: latest?.teamMember?.name || latest?.fosName || null,
        latestJourneyStatus: latest?.journeyStatus || null,
        latestIntentType: latest?.intentType || null,
        latestSiteVisitStatus: latest?.siteVisitStatus || null,
        createdAt: identity.createdAt,
        updatedAt: identity.updatedAt,
      };
  });

  if (paginated) return apiResponse({ items, total, page, pageSize });
  return apiResponse(items);
});
