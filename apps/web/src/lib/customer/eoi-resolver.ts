import { prisma } from "@goyal/db";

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
    return prisma.eOI.findFirst({
      where: {
        id: eoiId,
        OR: [{ customerId: null }, { customer: { userId } }],
        lead: {
          customerEmail: { equals: normalizedEmail, mode: "insensitive" },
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

  const lead = await prisma.lead.findFirst({
    where: {
      customerEmail: { equals: normalizedEmail, mode: "insensitive" },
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
  return !!eoi;
}
