import bcrypt from "bcryptjs";
import { prisma } from "@goyal/db";
import { withAuth, apiResponse, apiError, withApiRoute, ADMIN_STAFF_ROLES } from "@/lib/api";
import { writeAudit, getIpFromRequest } from "@/lib/services/audit";
import { rateLimitAsync } from "@/lib/rate-limit";

export const POST = withApiRoute("admin.account.password.post", async (req: Request) => {
  const { error, session } = await withAuth(ADMIN_STAFF_ROLES);
  if (error) return error;

  const limited = await rateLimitAsync(`account-password:${session!.user.id}`, 8, 60 * 60 * 1000);
  if (!limited.ok) return apiError("Too many password change attempts. Try again later.", 429);

  const body = await req.json().catch(() => ({}));
  const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
  const confirmPassword = typeof body.confirmPassword === "string" ? body.confirmPassword : "";

  if (!currentPassword) return apiError("Enter your current password");
  if (newPassword.length < 8) return apiError("New password must be at least 8 characters");
  if (!/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
    return apiError("New password must include at least one letter and one number");
  }
  if (newPassword !== confirmPassword) return apiError("The two passwords do not match");
  if (currentPassword === newPassword) return apiError("Choose a password that is different from the current one");

  const user = await prisma.user.findUnique({
    where: { id: session!.user.id },
    select: { id: true, passwordHash: true },
  });
  if (!user?.passwordHash) return apiError("This account cannot change a password here", 400);

  const matches = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!matches) return apiError("Current password is incorrect", 400);

  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await bcrypt.hash(newPassword, 12) },
  });

  await writeAudit({
    actorId: user.id,
    action: "ACCOUNT_PASSWORD_CHANGED",
    entityType: "User",
    entityId: user.id,
    ipAddress: getIpFromRequest(req),
  });

  return apiResponse({ success: true });
});
