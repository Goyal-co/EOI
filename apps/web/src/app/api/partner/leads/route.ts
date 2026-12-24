import { prisma } from "@goyal/db";
import { leadCreateSchema } from "@goyal/types";
import { withPartnerAuth, apiResponse, apiError, requireApprovedCP, withApiRoute } from "@/lib/api";
import { logServerError } from "@/lib/server-log";
import { NextResponse } from "next/server";
import { generateInviteToken } from "@goyal/auth";
import { getCustomerConfirmUrl, NotificationService } from "@goyal/email";
import { getSMSProvider } from "@goyal/integrations";
import { writeAudit, getIpFromRequest } from "@/lib/services/audit";
import { resolveLeadIntent } from "@/lib/leads/intent";
import {
  evaluateIdentityLock,
  getIdentityPunchContext,
  batchResolvePartnerLockStates,
  resolvePartnerLockState,
} from "@/lib/leads/identity-context";
import { optionalCustomerEmail, recordLeadEvent, resolveOrCreateLeadIdentity, sameCustomerContactClauses } from "@/lib/leads/identity";
import { isValidMobile, normalizeMobile, daysRemainingUntil, phoneLockWindowMs } from "@/lib/leads/phone";
import { getLeadLockPolicy } from "@/lib/services/system-settings";
import { isCpConfirmationFlowEnabled } from "@/lib/services/cp-confirmation-flow";
import { parseProjectUnitPreferences } from "@/lib/project-unit-preferences";
import { resolveTeamMemberForLead } from "@/lib/services/team-members";
import { getPartnerScope, leadScopeWhere } from "@/lib/partner-scope";
import { deferWork } from "@/lib/defer";
import { DocumentService } from "@/lib/services/document";
import { EOIEngine } from "@/lib/services/eoi-engine";

/** Punch returns after DB commit; CRM/email run in background. */
export const maxDuration = 60;

class LeadCreateConflict extends Error {
  constructor(
    message: string,
    readonly code: "DUPLICATE_LEAD" | "IDENTITY_LOCKED" | "PRIOR_CP_COOLDOWN",
  ) {
    super(message);
    this.name = "LeadCreateConflict";
  }
}

function isLeadCreateConflict(
  error: unknown,
): error is { message: string; code: "DUPLICATE_LEAD" | "IDENTITY_LOCKED" | "PRIOR_CP_COOLDOWN" } {
  if (error instanceof LeadCreateConflict) return true;
  if (!error || typeof error !== "object") return false;
  const e = error as { name?: string; code?: unknown; message?: unknown };
  return (
    e.name === "LeadCreateConflict"
    && (e.code === "DUPLICATE_LEAD" || e.code === "IDENTITY_LOCKED" || e.code === "PRIOR_CP_COOLDOWN")
    && typeof e.message === "string"
  );
}

function serializePartnerLead(lead: {
  id: string;
  leadId: string | null;
  titanCrmId: string | null;
  customerName: string;
  customerEmail: string;
  customerMobile: string;
  configuration: string | null;
  fosName: string | null;
  budget: string | null;
  city: string | null;
  notes: string | null;
  intentType: string;
  journeyStatus: string;
  confirmationStatus: string | null;
  project: { id: string; name: string; location: string; eoiStatus: string };
  cp: { companyName: string | null; mobile?: string | null; user: { name: string | null } };
}, publicLeadId: string, titanCrmId?: string) {
  return {
    id: lead.id,
    leadId: publicLeadId,
    titanCrmId: titanCrmId || lead.titanCrmId,
    customerName: lead.customerName,
    customerEmail: lead.customerEmail,
    customerMobile: lead.customerMobile,
    configuration: lead.configuration,
    fosName: lead.fosName,
    budget: lead.budget,
    city: lead.city,
    notes: lead.notes,
    intentType: lead.intentType,
    journeyStatus: lead.journeyStatus,
    confirmationStatus: lead.confirmationStatus,
    project: {
      id: lead.project.id,
      name: lead.project.name,
      location: lead.project.location,
      eoiStatus: lead.project.eoiStatus,
    },
    cp: {
      companyName: lead.cp.companyName,
      mobile: lead.cp.mobile ?? null,
      user: { name: lead.cp.user.name },
    },
  };
}

export const GET = withApiRoute("partner.leads.get", async (req: Request) => {
  const { error, session } = await withPartnerAuth();
  if (error) return error;
  const cpError = await requireApprovedCP(session!);
  if (cpError) return cpError;

  const { searchParams } = new URL(req.url);
  const facet = searchParams.get("facet")?.trim();
  const projectId = searchParams.get("projectId");
  const status = searchParams.get("status");
  const intentType = searchParams.get("intentType");
  const search = searchParams.get("search")?.trim();
  const fromDate = searchParams.get("fromDate");
  const toDate = searchParams.get("toDate");
  const fosName = searchParams.get("fosName")?.trim();
  const team = searchParams.get("team")?.trim();
  const teamMemberId = searchParams.get("teamMemberId")?.trim();
  const page = Math.max(1, Number(searchParams.get("page") || "1") || 1);
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") || "40") || 40));
  const includeHistory = searchParams.get("includeHistory") === "1";

  const cpId = session!.user.cpId!;
  const memberScope = leadScopeWhere(session!);

  // Lightweight facet for dashboard FOS filters — no lock / page payload.
  if (facet === "fosNames") {
    const rows = await prisma.lead.findMany({
      where: {
        cpId,
        ...memberScope,
      },
      select: { fosName: true, teamMember: { select: { name: true } } },
      take: 2000,
    });
    const names = new Set<string>();
    for (const row of rows) {
      const fos = row.fosName?.trim();
      const member = row.teamMember?.name?.trim();
      if (fos) names.add(fos);
      if (member) names.add(member);
    }
    return apiResponse({
      fosNames: Array.from(names).sort((a, b) => a.localeCompare(b)),
    });
  }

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

  const where = {
    cpId,
    ...memberScope,
    ...(projectId ? { projectId } : {}),
    ...(status === "ACTIVE" || status === "PUNCHED"
      ? { journeyStatus: { in: ["ACTIVE", "DRAFT"] as never } }
      : status && ["CONFIRMATION_PENDING", "DRAFT", "SUBMITTED", "APPROVED", "BOOKED", "REJECTED", "CORRECTION_PENDING", "LEAD_CONFIRMED"].includes(status)
        ? { journeyStatus: status as never }
        : status
          ? { id: "__invalid_status__" }
          : {}),
    ...(intentType === "EOI" || intentType === "LEAD_ONLY"
      ? { intentType: intentType as "EOI" | "LEAD_ONLY" }
      : {}),
    ...(teamMemberId ? { teamMemberId } : {}),
    ...(Object.keys(createdAtFilter).length ? { createdAt: createdAtFilter } : {}),
    ...(search || team || fosName
      ? {
          AND: [
            ...(fosName && !team
              ? [{
                  OR: [
                    { fosName: { equals: fosName, mode: "insensitive" as const } },
                    { teamMember: { name: { equals: fosName, mode: "insensitive" as const } } },
                  ],
                }]
              : []),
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
  };

  const [total, leads, projectAccess] = await Promise.all([
    prisma.lead.count({ where }),
    prisma.lead.findMany({
      where,
      include: {
        project: { select: { id: true, name: true, eoiStatus: true } },
        eoi: { select: { status: true, referenceNumber: true, chequeUploaded: true } },
        teamMember: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.cPProjectAccess.findMany({
      where: { cpId },
      include: {
        project: {
          select: {
            id: true,
            name: true,
            location: true,
            eoiStatus: true,
            eoiFormFiller: true,
            status: true,
          },
        },
      },
    }),
  ]);

  const phones = [...new Set(leads.map((l) => l.customerMobile).filter(Boolean))];
  const emails = [...new Set(leads.map((l) => l.customerEmail.trim().toLowerCase()).filter(Boolean))];

  const identities = leads.map((l) => ({
    mobile: normalizeMobile(l.customerMobile),
    email: l.customerEmail.trim().toLowerCase(),
  }));

  const now = new Date();

  const [cpIdentityLeads, lockCache] = await Promise.all([
    phones.length || emails.length
      ? prisma.lead.findMany({
          where: {
            cpId,
            journeyStatus: { not: "REJECTED" },
            OR: [
              ...(phones.length ? [{ customerMobile: { in: phones } }] : []),
              ...(emails.length
                ? emails.map((e) => ({ customerEmail: { equals: e, mode: "insensitive" as const } }))
                : []),
            ],
          },
          select: {
            projectId: true,
            customerMobile: true,
            customerEmail: true,
            leadId: true,
          },
        })
      : Promise.resolve([]),
    batchResolvePartnerLockStates({ cpId, identities, now }),
  ]);

  const result = leads.map((lead) => {
    const sameIdentity = (candidate: {
      customerMobile: string;
      customerEmail: string;
    }) => {
      const leadEmail = (lead.customerEmail || "").trim().toLowerCase();
      const candidateEmail = (candidate.customerEmail || "").trim().toLowerCase();
      if (candidate.customerMobile && lead.customerMobile) {
        return candidate.customerMobile === lead.customerMobile;
      }
      return Boolean(leadEmail && candidateEmail && candidateEmail === leadEmail);
    };
    const existingProjectIds = new Set(
      cpIdentityLeads
        .filter(sameIdentity)
        .map((candidate) => candidate.projectId),
    );
    const lockKey = `${normalizeMobile(lead.customerMobile)}|${(lead.customerEmail || "").trim().toLowerCase()}`;
    const lock = lockCache.get(lockKey);
    const availableProjects = projectAccess
      .map((access) => access.project)
      .filter(
        (project) =>
          (project.status === "ACTIVE" || project.status === "UPCOMING")
          && (lock?.canActivate || !existingProjectIds.has(project.id)),
      )
      .map((project) => ({
        id: project.id,
        name: project.name,
        location: project.location,
        eoiStatus: project.eoiStatus,
        eoiFormFiller: project.eoiFormFiller,
        action: project.eoiStatus === "OPEN" ? "EOI" : "LEAD_ONLY",
      }));
    const mappedProjects = projectAccess
      .map((access) => access.project)
      .filter((project) => existingProjectIds.has(project.id))
      .map((project) => ({
        id: project.id,
        name: project.name,
        eoiStatus: project.eoiStatus,
        eoiFormFiller: project.eoiFormFiller,
        action: project.eoiStatus === "OPEN" ? "EOI" : "LEAD_ONLY",
      }));

    const { inviteToken: _inviteToken, ...visibleLead } = lead;
    return {
      ...visibleLead,
      lockStatus: lock?.lockStatus ?? "NONE",
      isActiveLockHolder: lock?.isActiveLockHolder ?? false,
      lockExpiresAt: lock?.lockExpiresAt ?? null,
      lockDaysRemaining: lock?.lockDaysRemaining ?? 0,
      cooldownExpiresAt: lock?.cooldownExpiresAt ?? null,
      cooldownDaysRemaining: lock?.cooldownDaysRemaining ?? 0,
      canActivate: lock?.canActivate ?? false,
      availableProjects,
      mappedProjects,
      siteVisitHistory: [] as Array<{
        id: string;
        type?: string;
        occurredAt: string;
        projectName: string | null;
        salesperson: string | null;
        metadata: unknown;
      }>,
    };
  });

  if (includeHistory) {
    const leadIds = result.map((l) => l.id);
    const identityIds = [
      ...new Set(
        leads.map((l) => l.identityId).filter((id): id is string => Boolean(id)),
      ),
    ];
    if (identityIds.length && leadIds.length) {
      const events = await prisma.leadEvent.findMany({
        where: {
          identityId: { in: identityIds },
          cpId,
          type: { in: ["SITE_VISIT", "BOOKED"] },
        },
        orderBy: { occurredAt: "desc" },
        take: 100,
        include: { project: { select: { name: true } } },
      });
      const byLead = new Map<string, typeof events>();
      for (const ev of events) {
        if (!ev.leadId) continue;
        const list = byLead.get(ev.leadId) || [];
        list.push(ev);
        byLead.set(ev.leadId, list);
      }
      for (const row of result) {
        const list = byLead.get(row.id) || [];
        row.siteVisitHistory = list.map((ev) => ({
          id: ev.id,
          type: ev.type,
          occurredAt: ev.occurredAt.toISOString(),
          projectName: ev.project?.name || null,
          salesperson:
            ev.metadata && typeof ev.metadata === "object" && "salesperson" in ev.metadata
              ? String((ev.metadata as { salesperson?: unknown }).salesperson || "") || null
              : null,
          metadata: ev.metadata,
        }));
      }
    }
  }

  return apiResponse({
    items: result,
    total,
    page,
    pageSize,
  });
});

export const POST = withApiRoute("partner.leads.create", async (req: Request) => {
  const tag = (res: Response) => {
    // Lets us confirm which deployment is serving leads.partnergoyalco.com
    res.headers.set("x-eoi-punch", "v4");
    return res;
  };
  try {
    return tag(await postPartnerLead(req));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    logServerError("partner.leads.create", "Unhandled POST error", { status: 500 }, error);
    return tag(
      NextResponse.json(
        {
          error: "Could not save this lead. Wait a moment and punch again. If it still fails, contact support with the time of this attempt.",
          ...(process.env.NODE_ENV !== "production" ? { detail } : {}),
        },
        { status: 500 },
      ),
    );
  }
});

async function postPartnerLead(req: Request) {
  const { error, session } = await withPartnerAuth();
  if (error) return error;
  const cpError = await requireApprovedCP(session!);
  if (cpError) return cpError;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError("The punch form could not be read. Refresh the page and enter the customer details again.", 400);
  }
  const parsed = leadCreateSchema.safeParse(body);
  if (!parsed.success) return apiError(parsed.error.errors[0].message);

  const cpId = session!.user.cpId!;

  const [project, access] = await Promise.all([
    prisma.project.findUnique({
      where: { id: parsed.data.projectId },
      select: { eoiStatus: true, eoiFormFiller: true, name: true, location: true, unitPreferences: true, status: true },
    }),
    prisma.cPProjectAccess.findUnique({
      where: { cpId_projectId: { cpId, projectId: parsed.data.projectId } },
      select: { id: true },
    }),
  ]);
  if (!project) return apiError("This project was not found. Refresh the projects page and try again.", 404);
  if (!access) return apiError("You do not have access to this project. Ask admin to assign it to your partner account.", 403);
  if (project.status === "INACTIVE") {
    return apiError("This project is inactive. Choose an active project before punching this lead.", 400);
  }

  let intentType = parsed.data.intentType ?? (project.eoiStatus === "CLOSED" ? "LEAD_ONLY" : "EOI");

  const resolved = resolveLeadIntent(project.eoiStatus as "OPEN" | "CLOSED", intentType);
  if ("error" in resolved) return apiError(resolved.error, resolved.status);
  intentType = resolved.intentType;

  const submitAsCpEoi = Boolean(parsed.data.submitAsCpEoi);
  if (submitAsCpEoi) {
    if (intentType !== "EOI") {
      return apiError("This project is closed for EOI. Punch the lead instead of submitting EOI documents.", 400);
    }
    if (project.eoiFormFiller !== "CP") {
      return apiError("This project uses the customer EOI form. CP document submit is not allowed.", 400);
    }
    if (!parsed.data.eoiDocumentUrl || !parsed.data.chequeDocumentUrl) {
      return apiError("Upload the EOI document and cancelled cheque before submitting.", 400);
    }
    const role = session!.user.role;
    if (
      !DocumentService.isOwnedUpload(parsed.data.eoiDocumentUrl, role, session!.user.id)
      || !DocumentService.isOwnedUpload(parsed.data.chequeDocumentUrl, role, session!.user.id)
    ) {
      return apiError("Upload the EOI document and cancelled cheque from your own account before submitting.", 403);
    }
    const [eoiDocOk, chequeOk] = await Promise.all([
      DocumentService.objectExists(parsed.data.eoiDocumentUrl),
      DocumentService.objectExists(parsed.data.chequeDocumentUrl),
    ]);
    if (!eoiDocOk || !chequeOk) {
      return apiError("The uploaded EOI document or cancelled cheque is missing from storage. Upload both files again, then submit.", 400);
    }
  } else if (intentType === "EOI" && project.eoiFormFiller === "CP") {
    return apiError(
      "This project requires Channel Partner EOI submission with EOI document and cancelled cheque.",
      400,
    );
  }

  const mobile = normalizeMobile(parsed.data.mobile);
  const email = optionalCustomerEmail(parsed.data.email);
  if (!isValidMobile(mobile)) {
    return apiError(
      "Enter a valid mobile number. India: 10 digits starting with 6–9. Other countries: include + and country code, for example +14155552671.",
    );
  }

  const inviteToken = generateInviteToken();
  const inviteExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const isLeadOnly = intentType === "LEAD_ONLY";
  const scope = getPartnerScope(session!);

  let teamAssignment: { teamMemberId: string | null; fosName: string | null };
  let priorCpLead: { id: string } | null;
  let existingLead: { id: string } | null;
  let lockEval: Awaited<ReturnType<typeof evaluateIdentityLock>>;
  try {
    const [assignment, prior, existing, lock] = await Promise.all([
      resolveTeamMemberForLead(
        cpId,
        scope.teamMemberId ?? parsed.data.teamMemberId,
        scope.teamMemberId ? null : parsed.data.fosName,
      ),
      prisma.lead.findFirst({
        where: {
          cpId,
          journeyStatus: { not: "REJECTED" },
          OR: [
            ...sameCustomerContactClauses(mobile, email),
          ],
        },
        select: { id: true },
      }),
      prisma.lead.findFirst({
        where: {
          cpId,
          projectId: parsed.data.projectId,
          OR: [
            ...sameCustomerContactClauses(mobile, email),
          ],
          journeyStatus: { not: "REJECTED" },
        },
        select: { id: true },
      }),
      evaluateIdentityLock({ cpId, mobile, email }),
    ]);
    teamAssignment = assignment;
    priorCpLead = prior;
    existingLead = existing;
    lockEval = lock;
  } catch (error) {
    if (error instanceof Error && error.message === "Invalid team member") {
      return apiError("That team member is not on your account. Select a team member from the list, or choose Other and enter the FOS name.", 400);
    }
    throw error;
  }

  const isRemap = Boolean(priorCpLead);
  // Notify the customer only when an email was provided. The lead itself is always punched.
  const sendConfirmation = !submitAsCpEoi && Boolean(email) && (await isCpConfirmationFlowEnabled());

  let lead;
  let lockExpiresAtIso: string | null = null;
  let lockDaysRemaining = 0;
  try {
    const renewExisting = Boolean(existingLead && parsed.data.reactivate);
    if (renewExisting && existingLead) {
      const renewLock = await resolvePartnerLockState({ cpId, mobile, email });
      if (!renewLock.canActivate) {
        throw new LeadCreateConflict(
          "This lead cannot be activated right now. Wait until its lock expires, then try Activate again.",
          "DUPLICATE_LEAD",
        );
      }
      const previous = await prisma.lead.findUnique({
        where: { id: existingLead.id },
        select: { journeyStatus: true, eoi: { select: { status: true } } },
      });
      if (
        previous
        && (
          ["SUBMITTED", "APPROVED", "BOOKED", "CORRECTION_PENDING"].includes(previous.journeyStatus)
          || (previous.eoi && !["PENDING_SUBMISSION", "DRAFT"].includes(previous.eoi.status))
        )
      ) {
        throw new LeadCreateConflict(
          "This lead has already moved past punch. Open My Leads to continue it.",
          "DUPLICATE_LEAD",
        );
      }
    }
    if (existingLead && !renewExisting) {
      throw new LeadCreateConflict(
        "This customer is already registered on this project. Open the lead to punch another project.",
        "DUPLICATE_LEAD",
      );
    }

    if (!lockEval.ok) {
      throw new LeadCreateConflict(lockEval.message, lockEval.code);
    }
    if (lockEval.lockExpiresAt) {
      lockExpiresAtIso = lockEval.lockExpiresAt.toISOString();
      lockDaysRemaining = daysRemainingUntil(lockEval.lockExpiresAt);
    } else {
      const policy = await getLeadLockPolicy();
      if (policy.enabled) {
        const approx = new Date(Date.now() + phoneLockWindowMs(policy.lockDays));
        lockExpiresAtIso = approx.toISOString();
        lockDaysRemaining = daysRemainingUntil(approx);
      }
    }

    const { identity, createdLead } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${cpId}:${parsed.data.projectId}:${mobile}`}))`;
    if (email) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${cpId}:${parsed.data.projectId}:${email}`}))`;
    }
    const raced = await tx.lead.findFirst({
      where: {
        cpId,
        projectId: parsed.data.projectId,
        journeyStatus: { not: "REJECTED" },
        OR: [
          ...sameCustomerContactClauses(mobile, email),
        ],
      },
      select: { id: true },
    });
    if (raced && !renewExisting) {
      throw new LeadCreateConflict(
        "This customer is already registered on this project. Open the lead to punch another project.",
        "DUPLICATE_LEAD",
      );
    }
    const identity = await resolveOrCreateLeadIdentity({
      mobile,
      email,
      intentType,
      projectName: project.name,
    });

    const createdLead = renewExisting && existingLead
      ? await tx.lead.update({
        where: { id: existingLead.id },
        data: {
          customerName: parsed.data.customerName,
          customerEmail: email,
          customerMobile: mobile,
          configuration: parsed.data.configuration || null,
          fosName: teamAssignment.fosName,
          teamMemberId: teamAssignment.teamMemberId,
          budget: parsed.data.budget,
          city: parsed.data.city,
          notes: parsed.data.notes,
          intentType,
          journeyStatus: sendConfirmation ? "CONFIRMATION_PENDING" : "ACTIVE",
          confirmationStatus: sendConfirmation ? "PENDING" : null,
          confirmationSentAt: sendConfirmation ? new Date() : null,
          confirmationRespondedAt: null,
          customerId: null,
          leadStatus: "LEAD_REGISTERED",
          inviteToken,
          inviteExpiresAt,
          createdAt: new Date(),
        },
        include: {
          project: { select: { id: true, name: true, location: true, eoiStatus: true } },
          cp: { select: { companyName: true, mobile: true, user: { select: { name: true } } } },
          eoi: { select: { id: true } },
        },
      })
      : await tx.lead.create({
      data: {
        leadId: identity.publicLeadId,
        identityId: identity.identityId,
        cpId,
        projectId: parsed.data.projectId,
        customerName: parsed.data.customerName,
        customerEmail: email,
        customerMobile: mobile,
        configuration: parsed.data.configuration || null,
        fosName: teamAssignment.fosName,
        teamMemberId: teamAssignment.teamMemberId,
        budget: parsed.data.budget,
        city: parsed.data.city,
        notes: parsed.data.notes,
        intentType,
        journeyStatus: sendConfirmation ? "CONFIRMATION_PENDING" : "ACTIVE",
        confirmationStatus: sendConfirmation ? "PENDING" : null,
        confirmationSentAt: sendConfirmation ? new Date() : null,
        leadStatus: "LEAD_REGISTERED",
        inviteToken,
        inviteExpiresAt,
        ...(!isLeadOnly
          ? {
              eoi: {
                create: {
                  projectId: parsed.data.projectId,
                  cpId,
                  status: "PENDING_SUBMISSION",
                  filledBy: submitAsCpEoi ? "CP" : "CUSTOMER",
                  formData: submitAsCpEoi
                    ? {
                        punchSummary: {
                          customerName: parsed.data.customerName,
                          mobile,
                          email,
                          configuration: parsed.data.configuration || null,
                          fosName: teamAssignment.fosName,
                          budget: parsed.data.budget || null,
                          city: parsed.data.city || null,
                          notes: parsed.data.notes || null,
                        },
                      }
                    : undefined,
                },
              },
            }
          : {}),
      },
      include: {
        project: { select: { id: true, name: true, location: true, eoiStatus: true } },
        cp: { select: { companyName: true, mobile: true, user: { select: { name: true } } } },
        eoi: { select: { id: true } },
      },
    });

    return { identity, createdLead };
    });

    // Events + other-CP detection are not needed for the HTTP response.
    deferWork("partner.lead.events", async () => {
      const otherCpOnIdentity = await prisma.lead.findFirst({
        where: {
          identityId: identity.identityId,
          cpId: { not: cpId },
          journeyStatus: { not: "REJECTED" },
          id: { not: createdLead.id },
        },
        select: { id: true },
      });
      const eventType = isRemap
        ? "MAPPED"
        : otherCpOnIdentity
          ? "CP_ATTACHED"
          : "PUNCHED";

      await recordLeadEvent({
        identityId: identity.identityId,
        type: eventType,
        leadId: createdLead.id,
        cpId,
        projectId: parsed.data.projectId,
        actorType: "CP",
        metadata: {
          intentType,
          sendConfirmation,
          isRemap,
          identityCreated: identity.created,
        },
      });
      if (identity.created) {
        await recordLeadEvent({
          identityId: identity.identityId,
          type: "LOCK_STARTED",
          leadId: createdLead.id,
          cpId,
          projectId: parsed.data.projectId,
          actorType: "SYSTEM",
        });
      }
    });

    lead = createdLead;
    if (renewExisting && isLeadOnly && createdLead.eoi?.id) {
      await prisma.eOI.deleteMany({
        where: { id: createdLead.eoi.id, status: { in: ["PENDING_SUBMISSION", "DRAFT"] } },
      });
      lead = { ...createdLead, eoi: null };
    }
    if (renewExisting && !isLeadOnly) {
      const eoi = createdLead.eoi
        ? await prisma.eOI.update({
          where: { id: createdLead.eoi.id },
          data: {
            status: "PENDING_SUBMISSION",
            filledBy: submitAsCpEoi ? "CP" : "CUSTOMER",
            customerId: null,
          },
          select: { id: true },
        })
        : await prisma.eOI.create({
          data: {
            leadId: createdLead.id,
            cpId,
            projectId: parsed.data.projectId,
            status: "PENDING_SUBMISSION",
            filledBy: submitAsCpEoi ? "CP" : "CUSTOMER",
            formData: {
              personal: {
                fullName: parsed.data.customerName,
                email,
                mobile,
                city: parsed.data.city,
              },
            },
          },
          select: { id: true },
        });
      lead = { ...createdLead, eoi };
    }
  } catch (creationError) {
    if (isLeadCreateConflict(creationError)) {
      if (creationError.code === "DUPLICATE_LEAD") {
        const context = await getIdentityPunchContext(cpId, mobile, email);
        return apiError(creationError.message, 409, creationError.code, {
          existingLeadId: context.existingLeadId,
          leadId: context.publicLeadId,
          availableProjects: context.availableProjects,
          mappedProjects: context.mappedProjects,
          lockExpiresAt: context.lockExpiresAt,
          lockDaysRemaining: context.lockDaysRemaining,
        });
      }
      return apiError(creationError.message, 409, creationError.code);
    }
    console.error("[Partner leads] create failed:", creationError);
    const message =
      creationError instanceof Error ? creationError.message : "Could not save this lead";
    // LeadIdentity.leadId collisions are allocation races — not "customer already on project".
    const prismaMeta =
      creationError && typeof creationError === "object"
        ? (creationError as { code?: string; meta?: { target?: string | string[] } })
        : null;
    const target = prismaMeta?.meta?.target;
    const targetStr = Array.isArray(target) ? target.join(",") : String(target || "");
    const isLeadIdRace =
      prismaMeta?.code === "P2002" && /leadId/i.test(targetStr || message);
    if (isLeadIdRace) {
      return apiError(
        "Could not allocate a unique lead id. Punch again — this is not a duplicate customer.",
        409,
        "LEAD_ID_CONFLICT",
      );
    }
    // True project duplicate: unique on (cpId, projectId, mobile) or similar — not leadId alone.
    if (/unique|duplicate|P2002/i.test(message) && !/leadId/i.test(message)) {
      const context = await getIdentityPunchContext(cpId, mobile, email);
      return apiError(
        "This customer is already registered on this project. Open the lead to punch another project.",
        409,
        "DUPLICATE_LEAD",
        {
          existingLeadId: context.existingLeadId,
          leadId: context.publicLeadId,
          availableProjects: context.availableProjects,
          mappedProjects: context.mappedProjects,
          lockExpiresAt: context.lockExpiresAt,
          lockDaysRemaining: context.lockDaysRemaining,
        },
      );
    }
    if (/unique|duplicate|P2002/i.test(message)) {
      return apiError(
        "Could not create this lead because of a temporary id conflict. Punch again — this is not a duplicate customer.",
        409,
        "LEAD_ID_CONFLICT",
      );
    }
    if (/serializ|deadlock|40001|40P01|P2028|timed out|timeout/i.test(message)) {
      return apiError("Another submission is already in progress for this customer. Wait a few seconds, then punch again.", 409);
    }
    return NextResponse.json(
      {
        error: "Could not save this lead. Wait a moment and punch again. If it still fails, contact support with the time of this attempt.",
        ...(process.env.NODE_ENV !== "production" ? { detail: message } : {}),
      },
      { status: 500 },
    );
  }

  const publicLeadId = lead.leadId!;

  let cpEoiSubmitted = false;
  let cpEoiId: string | null = null;
  if (submitAsCpEoi && lead.eoi?.id) {
    cpEoiId = lead.eoi.id;
    const eoiDocName = parsed.data.eoiDocumentFileName || "eoi-document.pdf";
    const chequeName = parsed.data.chequeDocumentFileName || "cancelled-cheque.pdf";
    try {
    await prisma.document.createMany({
      data: [
        {
          eoiId: lead.eoi.id,
          cpId,
          type: "EOI_DOCUMENT",
          fileName: eoiDocName,
          fileUrl: parsed.data.eoiDocumentUrl!,
          fileSize: parsed.data.eoiDocumentFileSize ?? null,
          mimeType: parsed.data.eoiDocumentMimeType ?? DocumentService.mimeTypeFromFileName(eoiDocName),
        },
        {
          eoiId: lead.eoi.id,
          cpId,
          type: "CHEQUE",
          fileName: chequeName,
          fileUrl: parsed.data.chequeDocumentUrl!,
          fileSize: parsed.data.chequeDocumentFileSize ?? null,
          mimeType: parsed.data.chequeDocumentMimeType ?? DocumentService.mimeTypeFromFileName(chequeName),
        },
      ],
    });
    await prisma.eOI.update({
      where: { id: lead.eoi.id },
      data: { chequeUploaded: true },
    });
    await EOIEngine.transition({
      eoiId: lead.eoi.id,
      toStatus: "SUBMITTED",
      actorId: session!.user.id,
      chequeUploaded: true,
      expectedStatus: "PENDING_SUBMISSION",
    });
    cpEoiSubmitted = true;
    lead = {
      ...lead,
      journeyStatus: "SUBMITTED",
    };
    } catch (eoiError) {
      console.error("[Partner leads] CP EOI submit failed after lead punch:", eoiError);
      // The lead is already punched. Keep it registered so a retry is not blocked as a duplicate draft.
      await prisma.lead.updateMany({
        where: { id: lead.id, journeyStatus: "DRAFT" },
        data: { journeyStatus: "ACTIVE" },
      });
      const current = await prisma.lead.findUnique({
        where: { id: lead.id },
        select: { journeyStatus: true },
      });
      if (current) {
        lead = { ...lead, journeyStatus: current.journeyStatus };
      }
    }
  }

  if (!isLeadOnly && !sendConfirmation && lead.customerEmail.trim()) {
    try {
      const { ensureCustomerCredentials } = await import("@/lib/customer/credentials");
      const creds = await ensureCustomerCredentials({
        email: lead.customerEmail,
        name: lead.customerName,
        mobile: lead.customerMobile,
      });
      const customer = await prisma.customer.findFirst({
        where: { userId: creds.userId },
        select: { id: true },
      });
      if (customer) {
        await prisma.lead.update({ where: { id: lead.id }, data: { customerId: customer.id } });
        await prisma.eOI.updateMany({
          where: { leadId: lead.id, customerId: null },
          data: { customerId: customer.id },
        });
        if (creds.password) {
          const { getCustomerLoginUrl } = await import("@goyal/email");
          const customerLoginUrl = getCustomerLoginUrl();
          deferWork("partner.lead.customer-access", async () => {
            try {
              await NotificationService.notifyEOIInvitation({
                customerEmail: lead.customerEmail,
                customerName: lead.customerName,
                cpName: lead.cp.user.name || "Channel Partner",
                projectName: lead.project.name,
                projectLocation: lead.project.location,
                startingPrice: "",
                inviteUrl: customerLoginUrl,
                customerLoginUrl,
                password: creds.password,
                leadId: publicLeadId || undefined,
              });
            } catch (e) {
              console.error("[Partner leads] customer access email failed:", e);
            }
          });
        }
      }
    } catch (e) {
      console.error("[Partner leads] customer access setup failed:", e);
    }
  }

  const acceptUrl = getCustomerConfirmUrl(inviteToken, "accept");
  const rejectUrl = getCustomerConfirmUrl(inviteToken, "reject");

  const leadSnapshot = {
    id: lead.id,
    customerEmail: lead.customerEmail,
    customerName: lead.customerName,
    customerMobile: lead.customerMobile,
    city: lead.city,
    fosName: lead.fosName,
    notes: lead.notes,
    projectId: lead.projectId,
    cpId: lead.cpId,
    projectName: lead.project.name,
    projectLocation: lead.project.location,
    cpName: lead.cp.user.name || "Channel Partner",
    companyName: lead.cp.companyName || undefined,
    cpMobile: lead.cp.mobile || undefined,
  };

  // Return after DB commit so the partner UI is not blocked by CRM latency.
  // CRM sync continues in the background and updates titanCrmId when it lands.
  const titanCrmId: string | undefined = lead.titanCrmId || undefined;
  const crmSynced = Boolean(titanCrmId);
  if (!titanCrmId) {
    deferWork("partner.lead.crm", async () => {
      try {
        const { punchPartnerLeadToCrm } = await import("@/lib/services/goyal-crm-sync");
        const { buildIdentityProjectHistory } = await import("@/lib/leads/identity");
        const identityId = lead.identityId;
        const fullHistory = identityId
          ? await buildIdentityProjectHistory(identityId)
          : [
              {
                projectId: leadSnapshot.projectId,
                projectName: leadSnapshot.projectName,
                cpId: leadSnapshot.cpId,
                cpName: leadSnapshot.cpName,
                punchedAt: new Date().toISOString(),
                intentType,
                publicLeadId,
                journeyStatus: "ACTIVE",
              },
            ];
        const crmResult = await punchPartnerLeadToCrm({
          leadDbId: leadSnapshot.id,
          customerName: leadSnapshot.customerName,
          customerEmail: leadSnapshot.customerEmail,
          customerMobile: leadSnapshot.customerMobile,
          projectName: leadSnapshot.projectName,
          city: leadSnapshot.city,
          fosName: leadSnapshot.fosName,
          notes: leadSnapshot.notes,
          intentType,
          publicLeadId,
          channelPartnerId: leadSnapshot.cpId,
          channelPartnerName: leadSnapshot.cpName,
          channelPartnerMobile: leadSnapshot.cpMobile,
          projectId: leadSnapshot.projectId,
          projectHistory: fullHistory,
        });
        if (!crmResult.success || !crmResult.crmId) {
          console.error("[Goyal CRM] partner punch returned no lead id", leadSnapshot.id);
        }
      } catch (e) {
        console.error("[Goyal CRM] partner punch failed:", e);
      }
    });
  }

  deferWork("partner.lead.side-effects", async () => {
    if (sendConfirmation && leadSnapshot.customerEmail.trim()) {
      try {
        const emailResult = await NotificationService.notifyCustomerConfirmation({
          customerEmail: leadSnapshot.customerEmail,
          customerName: leadSnapshot.customerName,
          cpName: leadSnapshot.cpName,
          companyName: leadSnapshot.companyName,
          projectName: leadSnapshot.projectName,
          projectLocation: leadSnapshot.projectLocation,
          acceptUrl,
          rejectUrl,
          entityId: leadSnapshot.id,
          leadId: publicLeadId,
          intentType,
        });
        const delivered = emailResult.success && !emailResult.skipped && !emailResult.mocked;
        if (!emailResult.success || emailResult.skipped) {
          // Delivery failed. Keep the lead punched and allow a later resend.
          await prisma.lead.updateMany({
            where: { id: leadSnapshot.id, journeyStatus: "CONFIRMATION_PENDING" },
            data: { journeyStatus: "ACTIVE", confirmationSentAt: null },
          });
        }
        if (delivered) {
          const sms = getSMSProvider();
          await sms.sendSMS(
            leadSnapshot.customerMobile,
            `Goyal Hariyana Projects: ${leadSnapshot.cpName} invites you to confirm your interest in ${leadSnapshot.projectName}. Check your email for the confirmation link.`,
          );
        }
      } catch (e) {
        console.error("[Partner leads] confirmation notify failed:", e);
        await prisma.lead.updateMany({
          where: { id: leadSnapshot.id, journeyStatus: "CONFIRMATION_PENDING" },
          data: { journeyStatus: "ACTIVE", confirmationSentAt: null },
        }).catch(() => undefined);
      }
    }

    try {
      const { publishEvent } = await import("@goyal/integration-hub");
      await publishEvent({
        type: "lead.created",
        entityId: leadSnapshot.id,
        payload: {
          leadId: publicLeadId,
          eoiCpLeadId: leadSnapshot.id,
          customerName: leadSnapshot.customerName,
          customerEmail: leadSnapshot.customerEmail,
          customerPhone: leadSnapshot.customerMobile,
          customerMobile: leadSnapshot.customerMobile,
          projectId: leadSnapshot.projectId,
          titanCrmId,
          cpId: leadSnapshot.cpId,
          intentType,
        },
      });
      await prisma.lead.update({
        where: { id: leadSnapshot.id },
        data: { bookingLeadId: publicLeadId },
      });
    } catch (e) {
      console.error("[Integration Hub] deferred lead.created failed:", e);
    }

    try {
      await writeAudit({
        actorId: session!.user.id,
        action: isLeadOnly
          ? "LEAD_ONLY_PUNCHED"
          : sendConfirmation
            ? "LEAD_CREATED_WITH_CONFIRMATION"
            : "LEAD_PUNCHED",
        entityType: "Lead",
        entityId: leadSnapshot.id,
        metadata: { customerEmail: leadSnapshot.customerEmail, projectId: leadSnapshot.projectId, intentType },
        ipAddress: getIpFromRequest(req),
      });
    } catch (e) {
      console.error("[Partner leads] deferred audit failed:", e);
    }
  });

  let punchContext: Awaited<ReturnType<typeof getIdentityPunchContext>> | null = null;
  try {
    punchContext = await getIdentityPunchContext(cpId, mobile, email);
  } catch (e) {
    console.error("[Partner leads] punch context after create failed:", e);
  }

  return apiResponse({
    lead: serializePartnerLead(lead, publicLeadId, titanCrmId),
    intentType,
    // Optimistic: confirmation is queued; actual send happens in background.
    sentConfirmation: sendConfirmation,
    emailQueued: sendConfirmation,
    cpEoiSubmitted,
    eoiId: cpEoiId,
    crmSynced,
    crmQueued: !crmSynced,
    crmError: undefined,
    lockExpiresAt: lockExpiresAtIso,
    lockDaysRemaining,
    availableProjects: punchContext?.availableProjects || [],
    mappedProjects: punchContext?.mappedProjects || [],
    ...(process.env.NODE_ENV !== "production" && sendConfirmation
      ? { devConfirmationLinks: { acceptUrl, rejectUrl } }
      : {}),
  }, 201);
}
