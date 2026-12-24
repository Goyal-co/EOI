import { prisma, type LeadEventType, type Prisma } from "@goyal/db";
import { generateUniquePublicLeadId } from "@/lib/leads/id-generator";
import { normalizeMobile } from "@/lib/leads/phone";

type Tx = Prisma.TransactionClient | typeof prisma;

function isUniqueLeadIdConflict(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; meta?: { target?: string | string[] }; message?: string };
  if (e.code !== "P2002") return false;
  const target = e.meta?.target;
  const targets = Array.isArray(target) ? target.join(",") : String(target || "");
  return /leadId/i.test(targets) || /leadId/i.test(String(e.message || ""));
}

export function optionalCustomerEmail(email?: string | null): string {
  return (email || "").trim().toLowerCase();
}

export function customerEmailOrClauses(email?: string | null) {
  const emailLower = optionalCustomerEmail(email);
  return emailLower
    ? [{ customerEmail: { equals: emailLower, mode: "insensitive" as const } }]
    : [];
}

/** Phone identifies the customer. A shared email only matches a lead that has no mobile. */
export function sameCustomerContactClauses(mobile?: string | null, email?: string | null) {
  const phone = mobile ? normalizeMobile(mobile) : "";
  const emailLower = optionalCustomerEmail(email);
  if (!phone) return customerEmailOrClauses(emailLower);
  return [
    { customerMobile: phone },
    ...(emailLower
      ? [{
          customerMobile: "",
          customerEmail: { equals: emailLower, mode: "insensitive" as const },
        }]
      : []),
  ];
}

export function isSameCustomerContact(
  row: { customerMobile?: string | null; customerEmail?: string | null },
  mobile?: string | null,
  email?: string | null,
): boolean {
  const phone = mobile ? normalizeMobile(mobile) : "";
  const rowPhone = row.customerMobile ? normalizeMobile(row.customerMobile) : "";
  if (phone && rowPhone) return phone === rowPhone;
  const emailLower = optionalCustomerEmail(email);
  const rowEmail = optionalCustomerEmail(row.customerEmail);
  return Boolean(emailLower && rowEmail && emailLower === rowEmail);
}

export async function findLeadIdentityByContact(mobile: string, email: string, tx: Tx = prisma) {
  const phone = mobile ? normalizeMobile(mobile) : "";
  const emailLower = optionalCustomerEmail(email);
  if (phone) {
    const byPhone = await tx.leadIdentity.findFirst({
      where: {
        OR: [
          { primaryPhone: phone },
          { leads: { some: { customerMobile: phone } } },
        ],
      },
      orderBy: { createdAt: "asc" },
    });
    if (byPhone) return byPhone;
  }
  if (!emailLower) return null;
  const byEmail = await tx.leadIdentity.findMany({
    where: {
      OR: [
        { primaryEmail: { equals: emailLower, mode: "insensitive" as const } },
        { leads: { some: { OR: customerEmailOrClauses(emailLower) } } },
      ],
    },
    orderBy: { createdAt: "asc" },
    take: 5,
  });
  if (!phone) return byEmail[0] || null;
  return byEmail.find((identity) => {
    const existingPhone = identity.primaryPhone ? normalizeMobile(identity.primaryPhone) : "";
    return !existingPhone || existingPhone === phone;
  }) || null;
}

/**
 * Resolve an existing identity or create one with a new public leadId.
 * Reuses earliest matching public leadId from Lead rows when present and free.
 * Generates high-entropy ids with retry on LeadIdentity.leadId collisions.
 */
export async function resolveOrCreateLeadIdentity(params: {
  mobile: string;
  email: string;
  intentType: "EOI" | "LEAD_ONLY";
  projectName: string;
  tx?: Tx;
}): Promise<{ identityId: string; publicLeadId: string; created: boolean }> {
  const client = params.tx ?? prisma;
  const phone = normalizeMobile(params.mobile);
  const emailLower = optionalCustomerEmail(params.email);

  const existing = await findLeadIdentityByContact(phone, emailLower, client);
  if (existing) {
    void (async () => {
      try {
        await prisma.leadIdentity.update({
          where: { id: existing.id },
          data: {
            primaryPhone: existing.primaryPhone || phone,
            primaryEmail: existing.primaryEmail || emailLower,
          },
        });
        await prisma.lead.updateMany({
          where: {
            identityId: null,
            OR: [
              { customerMobile: phone },
              ...(/^[6-9]\d{9}$/.test(phone) ? [{ customerMobile: { endsWith: phone } }] : []),
              { leadId: existing.leadId },
            ],
          },
          data: { identityId: existing.id },
        });
      } catch (e) {
        console.error("[resolveOrCreateLeadIdentity] deferred attach failed:", e);
      }
    })();
    return {
      identityId: existing.id,
      publicLeadId: existing.leadId,
      created: false,
    };
  }

  const legacyLead = await client.lead.findFirst({
    where: {
      leadId: { not: null },
      OR: [
        { customerMobile: phone },
        ...(/^[6-9]\d{9}$/.test(phone) ? [{ customerMobile: { endsWith: phone } }] : []),
        ...(!phone ? customerEmailOrClauses(emailLower) : []),
      ],
    },
    orderBy: { createdAt: "asc" },
    select: { leadId: true },
  });

  // Only reuse a legacy public id if it is not already claimed by another identity.
  let preferredLeadId: string | null = null;
  if (legacyLead?.leadId) {
    const taken = await client.leadIdentity.findUnique({
      where: { leadId: legacyLead.leadId },
      select: { id: true },
    });
    if (!taken) preferredLeadId = legacyLead.leadId;
  }

  const maxAttempts = 8;
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const publicLeadId =
      attempt === 0 && preferredLeadId
        ? preferredLeadId
        : generateUniquePublicLeadId(params.intentType, params.projectName, attempt);

    try {
      const created = await client.leadIdentity.create({
        data: {
          leadId: publicLeadId,
          primaryPhone: phone,
          primaryEmail: emailLower,
        },
      });

      void prisma.lead
        .updateMany({
          where: {
            identityId: null,
            OR: [
              { customerMobile: phone },
              ...(/^[6-9]\d{9}$/.test(phone) ? [{ customerMobile: { endsWith: phone } }] : []),
              { leadId: publicLeadId },
            ],
          },
          data: { identityId: created.id },
        })
        .catch((e) => console.error("[resolveOrCreateLeadIdentity] orphan attach failed:", e));

      return {
        identityId: created.id,
        publicLeadId: created.leadId,
        created: true,
      };
    } catch (err) {
      lastError = err;
      // Race on preferred legacy id — fall through and mint a fresh unique id.
      if (isUniqueLeadIdConflict(err)) {
        preferredLeadId = null;
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Could not allocate a unique lead id. Punch again — this is not a duplicate customer.");
}

export async function recordLeadEvent(params: {
  identityId: string;
  type: LeadEventType;
  leadId?: string | null;
  cpId?: string | null;
  projectId?: string | null;
  actorType?: string | null;
  metadata?: Record<string, unknown>;
  occurredAt?: Date;
  tx?: Tx;
}) {
  const client = params.tx ?? prisma;
  return client.leadEvent.create({
    data: {
      identityId: params.identityId,
      type: params.type,
      leadId: params.leadId || null,
      cpId: params.cpId || null,
      projectId: params.projectId || null,
      actorType: params.actorType || null,
      metadata: (params.metadata || undefined) as Prisma.InputJsonValue | undefined,
      occurredAt: params.occurredAt || new Date(),
    },
  });
}

/** Ensure a Lead row has identityId; create/link identity from phone/email if needed. */
export async function ensureLeadHasIdentity(lead: {
  id: string;
  identityId?: string | null;
  customerMobile: string;
  customerEmail: string;
  leadId?: string | null;
  intentType?: string | null;
  project?: { name?: string } | null;
}) {
  if (lead.identityId) return lead.identityId;
  const resolved = await resolveOrCreateLeadIdentity({
    mobile: lead.customerMobile,
    email: lead.customerEmail,
    intentType: lead.intentType === "LEAD_ONLY" ? "LEAD_ONLY" : "EOI",
    projectName: lead.project?.name || "Project",
  });
  await prisma.lead.update({
    where: { id: lead.id },
    data: {
      identityId: resolved.identityId,
      ...(lead.leadId ? {} : { leadId: resolved.publicLeadId }),
    },
  });
  return resolved.identityId;
}

let historyBackfill: Promise<void> | null = null;

async function leadHasEvent(
  identityId: string,
  leadId: string,
  type: LeadEventType,
) {
  const existing = await prisma.leadEvent.findFirst({
    where: { identityId, leadId, type },
    select: { id: true },
  });
  return !!existing;
}

/** Recreate punch/history events for identities that predate event logging. */
export async function ensureIdentityHistoryEvents(identityId: string) {
  const identity = await prisma.leadIdentity.findUnique({
    where: { id: identityId },
    include: {
      leads: { orderBy: { createdAt: "asc" } },
      events: { select: { type: true, leadId: true } },
    },
  });
  if (!identity || identity.leads.length === 0) return;

  const firstLead = identity.leads[0];
  for (let index = 0; index < identity.leads.length; index += 1) {
    const lead = identity.leads[index];
    const punchType: LeadEventType =
      index === 0
        ? "PUNCHED"
        : lead.cpId !== firstLead.cpId
          ? "CP_ATTACHED"
          : "MAPPED";

    if (!(await leadHasEvent(identity.id, lead.id, punchType))) {
      await recordLeadEvent({
        identityId: identity.id,
        type: punchType,
        leadId: lead.id,
        cpId: lead.cpId,
        projectId: lead.projectId,
        actorType: "SYSTEM",
        occurredAt: lead.createdAt,
        metadata: { backfilled: true, intentType: lead.intentType },
      });
    }

    if (
      (lead.confirmationStatus === "ACCEPTED" || lead.journeyStatus === "LEAD_CONFIRMED")
      && !(await leadHasEvent(identity.id, lead.id, "CONFIRMED"))
    ) {
      await recordLeadEvent({
        identityId: identity.id,
        type: "CONFIRMED",
        leadId: lead.id,
        cpId: lead.cpId,
        projectId: lead.projectId,
        actorType: "SYSTEM",
        occurredAt: lead.confirmationRespondedAt || lead.createdAt,
        metadata: { backfilled: true },
      });
    }

    if (
      (lead.confirmationStatus === "REJECTED" || lead.journeyStatus === "REJECTED")
      && !(await leadHasEvent(identity.id, lead.id, "REJECTED"))
    ) {
      await recordLeadEvent({
        identityId: identity.id,
        type: "REJECTED",
        leadId: lead.id,
        cpId: lead.cpId,
        projectId: lead.projectId,
        actorType: "SYSTEM",
        occurredAt: lead.confirmationRespondedAt || lead.createdAt,
        metadata: { backfilled: true },
      });
    }

    if (lead.siteVisitStatus === "COMPLETED" && !(await leadHasEvent(identity.id, lead.id, "SITE_VISIT"))) {
      await recordLeadEvent({
        identityId: identity.id,
        type: "SITE_VISIT",
        leadId: lead.id,
        cpId: lead.cpId,
        projectId: lead.projectId,
        actorType: "SYSTEM",
        occurredAt: lead.siteVisitDate || lead.updatedAt,
        metadata: { backfilled: true },
      });
    }

    if (lead.journeyStatus === "BOOKED" && !(await leadHasEvent(identity.id, lead.id, "BOOKED"))) {
      await recordLeadEvent({
        identityId: identity.id,
        type: "BOOKED",
        leadId: lead.id,
        cpId: lead.cpId,
        projectId: lead.projectId,
        actorType: "SYSTEM",
        occurredAt: lead.updatedAt,
        metadata: { backfilled: true },
      });
    }
  }

  const hasLock = identity.events.some((event) => event.type === "LOCK_STARTED")
    || !!(await prisma.leadEvent.findFirst({
      where: { identityId: identity.id, type: "LOCK_STARTED" },
      select: { id: true },
    }));
  if (!hasLock) {
    await recordLeadEvent({
      identityId: identity.id,
      type: "LOCK_STARTED",
      leadId: firstLead.id,
      cpId: firstLead.cpId,
      projectId: firstLead.projectId,
      actorType: "SYSTEM",
      occurredAt: firstLead.createdAt,
      metadata: { backfilled: true },
    });
  }
}

export async function backfillMissingIdentityHistoryEvents() {
  if (!historyBackfill) {
    historyBackfill = (async () => {
      const identities = await prisma.leadIdentity.findMany({
        where: { leads: { some: {} } },
        select: {
          id: true,
          _count: { select: { events: true, leads: true } },
        },
        take: 300,
        orderBy: { updatedAt: "desc" },
      });
      for (const identity of identities) {
        if (identity._count.events >= identity._count.leads) continue;
        await ensureIdentityHistoryEvents(identity.id);
      }
    })().finally(() => {
      historyBackfill = null;
    });
  }
  await historyBackfill;
}

/** Full project history for CRM punch (all active leads under the identity). */
export async function buildIdentityProjectHistory(identityId: string) {
  const leads = await prisma.lead.findMany({
    where: {
      identityId,
      journeyStatus: { not: "REJECTED" },
    },
    include: {
      project: { select: { id: true, name: true } },
      cp: { select: { id: true, companyName: true, user: { select: { name: true } } } },
    },
    orderBy: { createdAt: "asc" },
  });

  return leads.map((l) => ({
    projectId: l.projectId,
    projectName: l.project?.name || null,
    cpId: l.cpId,
    cpName: l.cp?.companyName || l.cp?.user?.name || null,
    punchedAt: l.createdAt.toISOString(),
    intentType: l.intentType,
    publicLeadId: l.leadId,
    journeyStatus: l.journeyStatus,
  }));
}
