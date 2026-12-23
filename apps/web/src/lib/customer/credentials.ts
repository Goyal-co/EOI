import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@goyal/db";

/** Create or update a CUSTOMER user with a temporary password for portal login. */
export async function ensureCustomerCredentials(params: {
  email: string;
  name: string;
  mobile: string;
}): Promise<{ password?: string; created: boolean; userId: string }> {
  const email = params.email.trim().toLowerCase();
  if (!email) {
    throw new Error("A customer email is required to create a customer login");
  }

  const existing = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    include: { customerProfile: true },
  });

  if (existing) {
    if (existing.role !== "CUSTOMER") {
      throw new Error("This email is registered under a different portal role");
    }
    if (existing.status === "INACTIVE") {
      throw new Error("This customer account is inactive");
    }
    const password = existing.passwordHash
      ? undefined
      : `Gh${randomBytes(4).toString("hex")}@${Math.floor(100 + Math.random() * 900)}`;
    const passwordHash = password ? await bcrypt.hash(password, 12) : undefined;
    await prisma.user.update({
      where: { id: existing.id },
      data: {
        ...(passwordHash ? { passwordHash } : {}),
        name: params.name || existing.name,
        status: "ACTIVE",
      },
    });
    if (!existing.customerProfile) {
      await prisma.customer.create({
        data: {
          userId: existing.id,
          fullName: params.name,
          mobile: params.mobile,
        },
      });
    } else {
      await prisma.customer.update({
        where: { id: existing.customerProfile.id },
        data: {
          fullName: existing.customerProfile.fullName || params.name,
          mobile: existing.customerProfile.mobile || params.mobile,
        },
      });
    }
    return { password, created: false, userId: existing.id };
  }

  const password = `Gh${randomBytes(4).toString("hex")}@${Math.floor(100 + Math.random() * 900)}`;
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.user.create({
    data: {
      email,
      name: params.name,
      passwordHash,
      role: "CUSTOMER",
      status: "ACTIVE",
      customerProfile: {
        create: {
          fullName: params.name,
          mobile: params.mobile,
        },
      },
    },
  });

  return { password, created: true, userId: user.id };
}
