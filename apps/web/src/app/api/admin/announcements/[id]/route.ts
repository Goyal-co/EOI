import { prisma } from "@goyal/db";
import { announcementUpdateSchema } from "@goyal/types";
import { withAuth, apiResponse, apiError, withApiRoute, ADMIN_STAFF_ROLES } from "@/lib/api";
import { writeAudit, getIpFromRequest } from "@/lib/services/audit";

export const GET = withApiRoute("admin.announcements.get", async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { error } = await withAuth(ADMIN_STAFF_ROLES);
  if (error) return error;
  const { id } = await params;

  const row = await prisma.eoiAnnouncement.findUnique({
    where: { id },
    include: {
      project: { select: { id: true, name: true } },
      createdBy: { select: { name: true, email: true } },
      attachments: true,
      deliveries: { take: 50, orderBy: { sentAt: "desc" } },
    },
  });
  if (!row) return apiError("Not found", 404);
  return apiResponse(row);
});

export const PATCH = withApiRoute("admin.announcements.patch", async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { error, session } = await withAuth(ADMIN_STAFF_ROLES);
  if (error) return error;
  const { id } = await params;

  const existing = await prisma.eoiAnnouncement.findUnique({ where: { id } });
  if (!existing) return apiError("Not found", 404);

  const body = await req.json().catch(() => null);
  if (body && typeof body === "object" && (body as { restore?: unknown }).restore === true) {
    if (session!.user.role !== "ADMIN") {
      return apiError("Only an administrator can restore an archived announcement", 403);
    }
    if (existing.status !== "ARCHIVED") {
      return apiError("Only archived announcements can be restored", 400);
    }
    const restored = await prisma.eoiAnnouncement.update({
      where: { id },
      data: { status: "DRAFT", scheduledAt: null },
      include: { attachments: true, project: { select: { id: true, name: true } } },
    });
    await writeAudit({
      actorId: session!.user.id,
      action: "ANNOUNCEMENT_RESTORED",
      entityType: "EoiAnnouncement",
      entityId: id,
      metadata: { title: restored.title },
      ipAddress: getIpFromRequest(req),
    });
    return apiResponse(restored);
  }

  if (existing.status === "PUBLISHED" || existing.status === "ARCHIVED") {
    return apiError("Published or archived announcements cannot be edited", 400);
  }
  const parsed = announcementUpdateSchema.safeParse(body);
  if (!parsed.success) return apiError(parsed.error.errors[0].message);

  const scheduledAt = parsed.data.scheduledAt === undefined
    ? undefined
    : parsed.data.scheduledAt
      ? new Date(parsed.data.scheduledAt)
      : null;
  const expiresAt = parsed.data.expiresAt === undefined
    ? undefined
    : parsed.data.expiresAt
      ? new Date(parsed.data.expiresAt)
      : null;

  let status = existing.status;
  if (scheduledAt && scheduledAt > new Date()) status = "SCHEDULED";
  else if (existing.status === "SCHEDULED" && !scheduledAt) status = "DRAFT";

  const row = await prisma.eoiAnnouncement.update({
    where: { id },
    data: {
      ...(parsed.data.title !== undefined ? { title: parsed.data.title.trim() } : {}),
      ...(parsed.data.body !== undefined ? { body: parsed.data.body.trim() } : {}),
      ...(parsed.data.audience !== undefined ? { audience: parsed.data.audience } : {}),
      ...(parsed.data.channels !== undefined ? { channels: parsed.data.channels } : {}),
      ...(parsed.data.projectId !== undefined ? { projectId: parsed.data.projectId || null } : {}),
      ...(parsed.data.priority !== undefined ? { priority: parsed.data.priority } : {}),
      ...(scheduledAt !== undefined ? { scheduledAt } : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
      status,
    },
    include: { attachments: true, project: { select: { id: true, name: true } } },
  });

  await writeAudit({
    actorId: session!.user.id,
    action: "ANNOUNCEMENT_UPDATED",
    entityType: "EoiAnnouncement",
    entityId: id,
    metadata: { title: row.title, status: row.status },
    ipAddress: getIpFromRequest(req),
  });

  return apiResponse(row);
});

export const DELETE = withApiRoute("admin.announcements.delete", async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { error, session } = await withAuth(["ADMIN"]);
  if (error) return error;
  const { id } = await params;

  const existing = await prisma.eoiAnnouncement.findUnique({ where: { id }, select: { id: true, title: true, status: true } });
  if (!existing) return apiError("Not found", 404);

  await prisma.eoiAnnouncement.update({
    where: { id },
    data: { status: "ARCHIVED" },
  });
  await writeAudit({
    actorId: session!.user.id,
    action: "ANNOUNCEMENT_ARCHIVED",
    entityType: "EoiAnnouncement",
    entityId: id,
    metadata: { title: existing.title, previousStatus: existing.status },
    ipAddress: getIpFromRequest(req),
  });
  return apiResponse({ ok: true });
});
