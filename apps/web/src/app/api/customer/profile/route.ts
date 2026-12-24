import { prisma } from "@goyal/db";
import { customerProfileSchema } from "@goyal/types";
import { withAuth, apiResponse, apiError, withApiRoute } from "@/lib/api";
import { encryptPII, decryptPII } from "@/lib/crypto/pii";
import { isValidMobile, normalizeMobile } from "@/lib/leads/phone";
export const GET = withApiRoute("customer.profile.get", async () => {
  const { error, session } = await withAuth(["CUSTOMER"]);
  if (error) return error;

  const customer = await prisma.customer.findUnique({
    where: { userId: session!.user.id },
    include: { user: { select: { email: true, name: true, image: true, googleId: true } } },
  });
  if (!customer) return apiResponse(null);

  const { aadhaarEncrypted: _aadhaar, ...visible } = customer;
  return apiResponse({
    ...visible,
    panNumber: customer.panNumber ? decryptPII(customer.panNumber) : customer.panNumber,
  });
});

export const PUT = withApiRoute("customer.profile.put", async (req: Request) => {
  const { error, session } = await withAuth(["CUSTOMER"]);
  if (error) return error;

  const body = await req.json();
  const parsed = customerProfileSchema.safeParse(body);
  if (!parsed.success) return apiError(parsed.error.errors[0].message);

  const mobile = normalizeMobile(parsed.data.mobile);
  if (!isValidMobile(mobile)) {
    return apiError("Enter a valid mobile number. India: 10 digits starting with 6–9. Other countries: include + and country code, for example +14155552671.");
  }
  const pan = parsed.data.panNumber?.trim().toUpperCase();
  if (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
    return apiError("Enter a valid PAN number, for example ABCDE1234F.");
  }

  const current = await prisma.user.findUnique({
    where: { id: session!.user.id },
    select: { email: true },
  });
  if (!current) return apiError("Your customer profile was not found. Sign in again, then save Profile.", 404);
  const email = (parsed.data.email || current.email).trim().toLowerCase();

  if (email !== current.email.trim().toLowerCase()) {
    const taken = await prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" }, id: { not: session!.user.id } },
      select: { id: true },
    });
    if (taken) {
      return apiError("This email is already used by another account. Use a different email.", 409);
    }
  }

  let customer;
  try {
  customer = await prisma.$transaction(async (tx) => {
    const updated = await tx.customer.update({
      where: { userId: session!.user.id },
      data: {
        fullName: parsed.data.fullName,
        mobile,
        ...(parsed.data.panNumber !== undefined ? { panNumber: pan ? encryptPII(pan) : null } : {}),
      },
      include: { user: { select: { email: true, name: true, image: true } } },
    });
    await tx.user.update({
      where: { id: session!.user.id },
      data: { name: parsed.data.fullName, email },
    });
    if (email !== current.email.trim().toLowerCase()) {
      await tx.lead.updateMany({
        where: { customerId: updated.id },
        data: { customerEmail: email },
      });
    }
    const openLeads = await tx.lead.findMany({
      where: {
        customerId: updated.id,
        journeyStatus: { in: ["ACTIVE", "DRAFT", "CONFIRMATION_PENDING", "LEAD_CONFIRMED"] },
        customerMobile: { not: mobile },
      },
      select: { id: true, cpId: true, projectId: true },
    });
    for (const openLead of openLeads) {
      const conflict = await tx.lead.findFirst({
        where: {
          cpId: openLead.cpId,
          projectId: openLead.projectId,
          customerMobile: mobile,
          id: { not: openLead.id },
          journeyStatus: { not: "REJECTED" },
        },
        select: { id: true },
      });
      if (conflict) {
        throw new Error("PROFILE_MOBILE_CONFLICT");
      }
      await tx.lead.update({ where: { id: openLead.id }, data: { customerMobile: mobile } });
    }
    const { aadhaarEncrypted: _aadhaar, ...visible } = updated;
    return {
      ...visible,
      panNumber: updated.panNumber ? decryptPII(updated.panNumber) : updated.panNumber,
      user: { ...updated.user, email, name: parsed.data.fullName },
    };
  });
  } catch (e) {
    if (e instanceof Error && e.message === "PROFILE_MOBILE_CONFLICT") {
      return apiError("Another lead on this project already uses that mobile. Use a different mobile.", 409);
    }
    throw e;
  }

  return apiResponse(customer);
});
