import { prisma } from "@goyal/db";
import { withAuth, apiResponse, withApiRoute } from "@/lib/api";
import { leadScopeWhere } from "@/lib/partner-scope";
import type { UserRole } from "@goyal/types";

interface SearchResult {
  type: string;
  id: string;
  label: string;
  href: string;
}

export const GET = withApiRoute("search.get", async (req: Request) => {
  const { error, session } = await withAuth();
  if (error) return error;

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") || "").trim();
  if (q.length < 2) return apiResponse({ results: [] });

  const role = session!.user.role as UserRole;
  const results: SearchResult[] = [];

  if (role === "ADMIN" || role === "CP_MANAGER") {
    const phone = q.replace(/\D/g, "");
    const [projects, cps, identities, eois] = await Promise.all([
      prisma.project.findMany({
        where: { OR: [{ name: { contains: q, mode: "insensitive" } }, { location: { contains: q, mode: "insensitive" } }] },
        take: 5,
        select: { id: true, name: true },
      }),
      prisma.channelPartner.findMany({
        where: {
          OR: [
            { user: { name: { contains: q, mode: "insensitive" } } },
            { user: { email: { contains: q, mode: "insensitive" } } },
            { companyName: { contains: q, mode: "insensitive" } },
            { reraNumber: { contains: q, mode: "insensitive" } },
            { mobile: { contains: q } },
          ],
        },
        take: 5,
        include: { user: { select: { name: true } } },
      }),
      prisma.leadIdentity.findMany({
        where: {
          OR: [
            { id: q },
            { leadId: { contains: q, mode: "insensitive" } },
            { primaryEmail: { contains: q, mode: "insensitive" } },
            ...(phone.length >= 4 ? [{ primaryPhone: { contains: phone } }] : []),
            {
              leads: {
                some: {
                  OR: [
                    { id: q },
                    { customerName: { contains: q, mode: "insensitive" } },
                    { customerEmail: { contains: q, mode: "insensitive" } },
                    ...(phone.length >= 4 ? [{ customerMobile: { contains: phone } }] : []),
                  ],
                },
              },
            },
          ],
        },
        take: 5,
        include: {
          leads: {
            take: 1,
            orderBy: { createdAt: "desc" },
            select: { customerName: true },
          },
        },
      }),
      prisma.eOI.findMany({
        where: {
          OR: [
            { id: q },
            { referenceNumber: { contains: q, mode: "insensitive" } },
            { lead: { customerName: { contains: q, mode: "insensitive" } } },
            { lead: { customerEmail: { contains: q, mode: "insensitive" } } },
            ...(phone.length >= 4 ? [{ lead: { customerMobile: { contains: phone } } }] : []),
          ],
        },
        take: 5,
        include: { lead: { select: { customerName: true } } },
      }),
    ]);

    results.push(
      ...projects.map((p) => ({ type: "project", id: p.id, label: p.name, href: `/admin/projects?q=${encodeURIComponent(p.name)}` })),
      ...cps.map((c) => ({ type: "cp", id: c.id, label: c.user.name || "CP", href: `/admin/channel-partners?id=${encodeURIComponent(c.id)}` })),
      ...identities.map((identity) => ({
        type: "lead",
        id: identity.id,
        label: identity.leads[0]?.customerName
          ? `${identity.leads[0].customerName} · ${identity.leadId}`
          : identity.leadId,
        href: `/admin/leads?q=${encodeURIComponent(identity.leadId)}`,
      })),
      ...eois.map((e) => ({ type: "eoi", id: e.id, label: e.referenceNumber || e.lead.customerName, href: `/admin/eois?id=${encodeURIComponent(e.id)}` })),
    );
  }

  if ((role === "CHANNEL_PARTNER" || role === "CP_TEAM_MEMBER") && session!.user.cpId) {
    const cpId = session!.user.cpId;
    const [projects, leads] = await Promise.all([
      prisma.cPProjectAccess.findMany({
        where: { cpId, project: { status: { in: ["ACTIVE", "UPCOMING"] }, name: { contains: q, mode: "insensitive" } } },
        take: 5,
        include: { project: { select: { id: true, name: true } } },
      }),
      prisma.lead.findMany({
        where: {
          cpId,
          AND: [
            leadScopeWhere(session!),
            {
          OR: [
            { customerName: { contains: q, mode: "insensitive" } },
            { customerEmail: { contains: q, mode: "insensitive" } },
            { customerMobile: { contains: q } },
            { leadId: { contains: q, mode: "insensitive" } },
          ],
            },
          ],
        },
        take: 5,
        select: { id: true, customerName: true },
      }),
    ]);

    results.push(
      ...projects.map((a) => ({ type: "project", id: a.project.id, label: a.project.name, href: `/partner/projects/${a.project.id}` })),
      ...leads.map((l) => ({ type: "lead", id: l.id, label: l.customerName, href: `/partner/leads?search=${encodeURIComponent(l.customerName)}` })),
    );
  }

  if (role === "CUSTOMER") {
    const eois = await prisma.eOI.findMany({
      where: {
        AND: [
          {
            OR: [
              { customer: { userId: session!.user.id } },
              { customerId: null, lead: { customer: { userId: session!.user.id } } },
            ],
          },
          {
            OR: [
              { referenceNumber: { contains: q, mode: "insensitive" } },
              { project: { name: { contains: q, mode: "insensitive" } } },
            ],
          },
        ],
      },
      take: 5,
      include: { project: { select: { name: true } } },
    });
    results.push(
      ...eois.map((e) => ({ type: "eoi", id: e.id, label: e.referenceNumber || e.project.name, href: `/customer/my-eoi?eoiId=${encodeURIComponent(e.id)}` })),
    );
  }

  return apiResponse({ results: results.slice(0, 10) });
});
