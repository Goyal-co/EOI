import bcrypt from "bcryptjs";
import { prisma } from "@goyal/db";
import { resetPasswordSchema } from "@goyal/types";
import { apiResponse, apiError, withApiRoute } from "@/lib/api";

export const POST = withApiRoute("auth.reset-password.post", async (req: Request) => {
  const body = await req.json();
  const parsed = resetPasswordSchema.safeParse(body);
  if (!parsed.success) return apiError(parsed.error.errors[0].message);

  const record = await prisma.passwordResetToken.findUnique({
    where: { token: parsed.data.token },
    include: { user: true },
  });

  if (!record || record.expiresAt < new Date()) {
    return apiError("Invalid or expired reset token", 400);
  }

  if (
    record.user.role !== "CHANNEL_PARTNER"
    && record.user.role !== "CP_TEAM_MEMBER"
    && record.user.role !== "CUSTOMER"
    && record.user.role !== "ADMIN"
    && record.user.role !== "CP_MANAGER"
  ) {
    return apiError("Invalid reset token", 400);
  }

  if (record.user.status === "INACTIVE") {
    return apiError("This account is inactive. Ask an administrator to reactivate it before resetting the password.", 403);
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: record.userId },
      data: {
        passwordHash,
        ...(record.user.role === "CP_TEAM_MEMBER" && record.user.status === "PENDING" ? { status: "ACTIVE" } : {}),
      },
    }),
    prisma.passwordResetToken.deleteMany({ where: { userId: record.userId } }),
  ]);

  return apiResponse({ success: true });
});
