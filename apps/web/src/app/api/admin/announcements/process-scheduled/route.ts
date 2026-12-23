import { withAuth, apiResponse, apiError, withApiRoute, ADMIN_STAFF_ROLES } from "@/lib/api";
import { AnnouncementService } from "@goyal/email";
import { writeAudit, getIpFromRequest } from "@/lib/services/audit";

export const POST = withApiRoute("admin.announcements.processScheduled", async (req: Request) => {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.get("authorization");
  const bearerOk = cronSecret && authHeader === `Bearer ${cronSecret}`;
  let actorId: string | undefined;

  if (!bearerOk) {
    const { error, session } = await withAuth(ADMIN_STAFF_ROLES);
    if (error) return error;
    actorId = session!.user.id;
  }

  try {
    const result = await AnnouncementService.processScheduled();
    await writeAudit({
      actorId,
      action: "ANNOUNCEMENTS_SCHEDULED_PROCESSED",
      entityType: "EoiAnnouncement",
      entityId: "scheduled",
      metadata: result && typeof result === "object" ? (result as Record<string, unknown>) : undefined,
      ipAddress: getIpFromRequest(req),
    });
    return apiResponse(result);
  } catch (e) {
    return apiError(e instanceof Error ? e.message : "Processing failed", 500);
  }
});
