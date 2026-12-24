import { prisma } from "@goyal/db";
import { withAuth, apiResponse, apiError, withApiRoute } from "@/lib/api";
import { leadScopeWhere } from "@/lib/partner-scope";

async function fetchBookingStatus(leadId: string) {
  const hubUrl = process.env.BOOKING_INVENTORY_URL ?? process.env.INTEGRATION_HUB_URL;
  if (!hubUrl) return null;

  try {
    const res = await fetch(`${hubUrl}/api/integration/leads/${encodeURIComponent(leadId)}/status`, {
      headers: {
        "x-integration-secret": process.env.INTEGRATION_WEBHOOK_SECRET ?? "",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export const GET = withApiRoute("partner.leads.id.booking-status.get", async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { error, session } = await withAuth(["CHANNEL_PARTNER", "CP_TEAM_MEMBER", "ADMIN", "CP_MANAGER"]);
  if (error) return error;

  const { id } = await params;
  const lead = await prisma.lead.findFirst({
    where: session!.user.role === "ADMIN" || session!.user.role === "CP_MANAGER"
      ? { id }
      : { id, cpId: session!.user.cpId!, ...leadScopeWhere(session!) },
    select: {
      id: true,
      leadId: true,
      titanCrmId: true,
      bookingLeadId: true,
      customerName: true,
      customerEmail: true,
      customerMobile: true,
      leadStatus: true,
      journeyStatus: true,
      createdAt: true,
      project: { select: { name: true } },
      eoi: { select: { status: true, referenceNumber: true } },
    },
  });

  if (!lead) return apiError("This lead was not found on your partner account. Refresh My Leads and open it again.", 404);

  const publicLeadId = lead.bookingLeadId ?? lead.leadId;
  const bookingData = publicLeadId ? await fetchBookingStatus(publicLeadId) : null;

  const timeline = [
    { event: "LEAD_CREATED", at: lead.createdAt.toISOString() },
    ...(lead.eoi
      ? [{ event: "EOI_LINKED" as const, at: lead.createdAt.toISOString(), status: lead.eoi.status }]
      : []),
    ...(bookingData?.timeline ?? []),
  ];

  return apiResponse({
    lead,
    bookingStatus: bookingData ?? {
      linked: Boolean(lead.bookingLeadId),
      bookingLeadId: lead.bookingLeadId ?? null,
      unavailable: true,
    },
    timeline,
  });
});
