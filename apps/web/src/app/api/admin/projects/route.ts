import { prisma } from "@goyal/db";
import { projectSchema, projectEoiRuleSchema } from "@goyal/types";
import { withAuth, apiResponse, apiError, withApiRoute, ADMIN_STAFF_ROLES } from "@/lib/api";
import { resolveProjectBannerUrl } from "@/lib/project-banner";
import { writeAudit, getIpFromRequest } from "@/lib/services/audit";

function normalizeLocationLink(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  return value.trim();
}

export const GET = withApiRoute("admin.projects.get", async () => {
  const { error } = await withAuth(ADMIN_STAFF_ROLES);
  if (error) return error;

  const projects = await prisma.project.findMany({
    include: {
      _count: { select: { leads: true, eois: true, cpAccess: true } },
      eois: { where: { status: { in: ["APPROVED", "CLOSED"] } }, select: { id: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return apiResponse(
    await Promise.all(
      projects.map(async (p) => ({
        id: p.id,
        name: p.name,
        location: p.location,
        locationLink: p.locationLink,
        tags: p.tags,
        status: p.status,
        eoiStatus: p.eoiStatus,
        eoiFormFiller: p.eoiFormFiller,
        startingPrice: Number(p.startingPrice),
        possessionDate: p.possessionDate,
        bannerUrl: await resolveProjectBannerUrl(p.bannerUrl),
        eoiCount: p._count.eois,
        activeCPs: p._count.cpAccess,
        closures: p.eois.length,
        createdAt: p.createdAt,
      }))
    )
  );
});

export const POST = withApiRoute("admin.projects.post", async (req: Request) => {
  const { error, session } = await withAuth(ADMIN_STAFF_ROLES);
  if (error) return error;

  const body = await req.json();
  const { eoiRule, ...rest } = body;
  const parsed = projectSchema.safeParse(rest);
  if (!parsed.success) return apiError(parsed.error.errors[0].message);
  const ruleParsed = eoiRule ? projectEoiRuleSchema.safeParse(eoiRule) : null;
  if (ruleParsed && !ruleParsed.success) return apiError(ruleParsed.error.errors[0].message);

  const project = await prisma.project.create({
    data: {
      name: parsed.data.name,
      location: parsed.data.location,
      locationLink: normalizeLocationLink(parsed.data.locationLink),
      startingPrice: parsed.data.startingPrice,
      possessionDate: parsed.data.possessionDate ? new Date(parsed.data.possessionDate) : null,
      description: parsed.data.description || null,
      tags: parsed.data.tags || [],
      amenities: parsed.data.amenities || [],
      faqs: parsed.data.faqs || [],
      unitPreferences: parsed.data.unitPreferences || [],
      eoiStatus: parsed.data.eoiStatus,
      eoiFormFiller: parsed.data.eoiFormFiller ?? "CUSTOMER",
      status: parsed.data.status,
      bannerUrl: typeof body.bannerUrl === "string" ? body.bannerUrl : null,
    },
  });

  if (ruleParsed?.success) {
    await prisma.eOIRule.create({
      data: {
        projectId: project.id,
        minBudget: ruleParsed.data.minBudget,
        requiredDocuments: ruleParsed.data.requiredDocuments || [],
      },
    });
  }

  await writeAudit({
    actorId: session!.user.id,
    action: "PROJECT_CREATED",
    entityType: "Project",
    entityId: project.id,
    metadata: { name: project.name, status: project.status, eoiStatus: project.eoiStatus },
    ipAddress: getIpFromRequest(req),
  });

  return apiResponse(project, 201);
});
