import { withAuth, apiResponse, apiError, withApiRoute, ADMIN_STAFF_ROLES } from "@/lib/api";
import { AnnouncementService } from "@goyal/email";
import { writeAudit, getIpFromRequest } from "@/lib/services/audit";

export const POST = withApiRoute("admin.announcements.publish", async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { error, session } = await withAuth(ADMIN_STAFF_ROLES);
  if (error) return error;
  const { id } = await params;

  try {
    const result = await AnnouncementService.publish(id);
    await writeAudit({
      actorId: session!.user.id,
      action: "ANNOUNCEMENT_PUBLISHED",
      entityType: "EoiAnnouncement",
      entityId: id,
      ipAddress: getIpFromRequest(req),
    });
    return apiResponse(result);
  } catch (e) {
    return apiError(e instanceof Error ? e.message : "Publish failed", 400);
  }
});
