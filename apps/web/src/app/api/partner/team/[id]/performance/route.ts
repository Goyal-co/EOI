import {
  withPartnerAuth,
  apiResponse,
  apiError,
  requireApprovedCP,
  requirePartnerOwner,
  withApiRoute,
} from "@/lib/api";
import { computeTeamMemberPerformance } from "@/lib/services/team-members";
import { prisma } from "@goyal/db";

export const GET = withApiRoute("partner.team.performance", async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { error, session } = await withPartnerAuth();
  if (error) return error;
  const cpError = await requireApprovedCP(session!);
  if (cpError) return cpError;
  const ownerError = await requirePartnerOwner(session!);
  if (ownerError) return ownerError;

  const { id } = await params;
  const cpId = session!.user.cpId!;
  const member = await prisma.cPTeamMember.findFirst({ where: { id, cpId } });
  if (!member) return apiError("This team member was not found on your account. Refresh the team page and try again.", 404);

  const url = new URL(req.url);
  const fromDate = url.searchParams.get("fromDate");
  const toDate = url.searchParams.get("toDate");
  const parsedFrom = fromDate ? new Date(fromDate.includes("T") ? fromDate : `${fromDate}T00:00:00`) : undefined;
  const parsedTo = toDate ? new Date(toDate.includes("T") ? toDate : `${toDate}T00:00:00`) : undefined;
  const from = parsedFrom && !Number.isNaN(parsedFrom.getTime()) ? parsedFrom : undefined;
  const to = parsedTo && !Number.isNaN(parsedTo.getTime()) ? parsedTo : undefined;
  if (to) to.setHours(23, 59, 59, 999);

  const performance = await computeTeamMemberPerformance(cpId, id, from, to);
  return apiResponse({ member, performance });
});
