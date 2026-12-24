import { prisma } from "@goyal/db";
import { normalizeMobile } from "@/lib/leads/phone";

export async function customerEmailLeadFilter(userId: string, email: string) {
  const normalizedEmail = (email || "").trim().toLowerCase();
  const customer = await prisma.customer.findUnique({
    where: { userId },
    select: { mobile: true },
  });
  const mobile = customer?.mobile ? normalizeMobile(customer.mobile) : "";
  return {
    customerEmail: { equals: normalizedEmail, mode: "insensitive" as const },
    ...(mobile ? { customerMobile: { in: [mobile, ""] } } : {}),
  };
}

export async function resolveCustomerEoi(userId: string, email: string, eoiId?: string | null) {
  const normalizedEmail = (email || "").trim().toLowerCase();
  const owned = {
    OR: [
      { customer: { userId } },
      { customerId: null, lead: { customer: { userId } } },
    ],
  };
  if (eoiId) {
    const eoi = await prisma.eOI.findFirst({
      where: { id: eoiId, ...owned },
    });
    if (eoi) return eoi;
    if (!normalizedEmail) return null;
    const contact = await customerEmailLeadFilter(userId, normalizedEmail);
    return prisma.eOI.findFirst({
      where: {
        id: eoiId,
        OR: [{ customerId: null }, { customer: { userId } }],
        lead: {
          ...contact,
          intentType: "EOI",
          OR: [
            { confirmationStatus: "ACCEPTED" },
            { confirmationStatus: null, journeyStatus: { not: "REJECTED" } },
          ],
        },
      },
    });
  }

  const eoi = await prisma.eOI.findFirst({
    where: owned,
    orderBy: { createdAt: "desc" },
  });
  if (eoi) return eoi;
  if (!normalizedEmail) return null;

  const contact = await customerEmailLeadFilter(userId, normalizedEmail);
  const lead = await prisma.lead.findFirst({
    where: {
      ...contact,
      intentType: "EOI",
      AND: [
        {
          OR: [
            { confirmationStatus: "ACCEPTED" },
            { confirmationStatus: null, journeyStatus: { not: "REJECTED" } },
          ],
        },
        { OR: [{ customerId: null }, { customer: { userId } }] },
      ],
    },
    include: { eoi: true },
    orderBy: { createdAt: "desc" },
  });
  if (lead?.eoi && lead.eoi.customerId && lead.eoi.customerId !== lead.customerId) return null;
  return lead?.eoi ?? null;
}

export async function customerOwnsProjectAsset(userId: string, projectId: string) {
  const eoi = await prisma.eOI.findFirst({
    where: {
      projectId,
      OR: [
        { customer: { userId } },
        { customerId: null, lead: { customer: { userId } } },
      ],
    },
  });
  if (eoi) return true;

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  const normalizedEmail = (user?.email || "").trim().toLowerCase();
  if (!normalizedEmail) return false;
  const contact = await customerEmailLeadFilter(userId, normalizedEmail);
  const lead = await prisma.lead.findFirst({
    where: {
      projectId,
      ...contact,
      intentType: "EOI",
      customerId: null,
      OR: [
        { confirmationStatus: "ACCEPTED" },
        { confirmationStatus: null, journeyStatus: { not: "REJECTED" } },
      ],
    },
    select: { id: true },
  });
  return !!lead;
}
