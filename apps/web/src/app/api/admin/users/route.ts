import bcrypt from "bcryptjs";
import { prisma } from "@goyal/db";
import { adminUserCreateSchema } from "@goyal/types";
import { withAuth, apiResponse, apiError, withApiRoute } from "@/lib/api";
import { writeAudit, getIpFromRequest } from "@/lib/services/audit";

export const GET = withApiRoute("admin.users.get", async (req: Request) => {
  const { error } = await withAuth(["ADMIN"]);
  if (error) return error;

  const { searchParams } = new URL(req.url);
  const roleParam = searchParams.get("role");
  const role = roleParam === "CP_MANAGER" ? "CP_MANAGER" : roleParam === "ADMIN" ? "ADMIN" : undefined;

  const users = await prisma.user.findMany({
    where: role ? { role } : { role: { in: ["ADMIN", "CP_MANAGER"] } },
    select: { id: true, name: true, email: true, status: true, role: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });

  return apiResponse(users);
});

export const POST = withApiRoute("admin.users.post", async (req: Request) => {
  const { error, session } = await withAuth(["ADMIN"]);
  if (error) return error;

  const body = await req.json();
  const parsed = adminUserCreateSchema.safeParse(body);
  if (!parsed.success) return apiError(parsed.error.errors[0].message);

  const role = parsed.data.role === "CP_MANAGER" ? "CP_MANAGER" : "ADMIN";
  const email = parsed.data.email.trim().toLowerCase();
  const existing = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });
  if (existing) return apiError("Email already registered", 409);

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const user = await prisma.user.create({
    data: {
      email,
      name: parsed.data.name.trim(),
      role,
      status: "ACTIVE",
      passwordHash,
      adminProfile: { create: {} },
    },
    select: { id: true, name: true, email: true, status: true, role: true },
  });

  await writeAudit({
    actorId: session!.user.id,
    action: "STAFF_INVITED",
    entityType: "User",
    entityId: user.id,
    metadata: { email: user.email, role: user.role },
    ipAddress: getIpFromRequest(req),
  });

  return apiResponse(user, 201);
});
