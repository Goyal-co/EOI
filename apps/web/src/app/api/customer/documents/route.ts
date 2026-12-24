import { prisma } from "@goyal/db";
import { documentUploadSchema } from "@goyal/types";
import { withAuth, apiResponse, apiError, withApiRoute } from "@/lib/api";
import { DocumentService } from "@/lib/services/document";
import { writeAudit, getIpFromRequest } from "@/lib/services/audit";
import { resolveCustomerEoi } from "@/lib/customer/eoi-resolver";

export const GET = withApiRoute("customer.documents.get", async (req: Request) => {
  const { error, session } = await withAuth(["CUSTOMER"]);
  if (error) return error;

  const { searchParams } = new URL(req.url);
  const eoiId = searchParams.get("eoiId");

  const eoi = await resolveCustomerEoi(session!.user.id, session!.user.email!, eoiId);
  if (!eoi) return apiResponse([]);

  const documents = await DocumentService.getDocumentsByEOI(eoi.id);
  return apiResponse(documents);
});

export const POST = withApiRoute("customer.documents.post", async (req: Request) => {
  const { error, session } = await withAuth(["CUSTOMER"]);
  if (error) return error;

  const { searchParams } = new URL(req.url);
  const eoiId = searchParams.get("eoiId");

  const eoi = await resolveCustomerEoi(session!.user.id, session!.user.email!, eoiId);
  if (!eoi) return apiError("No EOI found", 404);

  if (eoi.filledBy === "CP") {
    return apiError(
      "This EOI was submitted by your channel partner. Please contact them for updates.",
      403,
      "CP_FILLED_EOI",
    );
  }

  if (!["PENDING_SUBMISSION", "DRAFT", "CORRECTION_REQUESTED"].includes(eoi.status)) {
    return apiError("Documents cannot be changed after this EOI has been submitted.", 409);
  }

  const body = await req.json();
  const parsed = documentUploadSchema.safeParse(body);
  if (!parsed.success) return apiError(parsed.error.errors[0].message);

  if (!DocumentService.canRoleUploadType("CUSTOMER", parsed.data.type)) {
    return apiError("Customers can only upload PAN, Aadhaar, and cheque documents.", 400);
  }
  if (!DocumentService.isOwnedUpload(parsed.data.fileUrl, "CUSTOMER", session!.user.id)) {
    return apiError("Upload this document from your own account before saving it.", 403);
  }
  const exists = await DocumentService.objectExists(parsed.data.fileUrl);
  if (!exists) {
    return apiError("The uploaded file is missing from storage. Upload it again, then save.", 400);
  }

  const existing = await prisma.document.findMany({
    where: { eoiId: eoi.id, type: parsed.data.type },
    select: { id: true, fileUrl: true },
  });

  const doc = await DocumentService.saveDocument({
    ...parsed.data,
    eoiId: eoi.id,
    skipStorageCheck: true,
  });
  for (const previous of existing) {
    if (previous.fileUrl === doc.fileUrl) {
      await prisma.document.delete({ where: { id: previous.id } }).catch(() => undefined);
      continue;
    }
    await DocumentService.deleteDocument(previous.id).catch((cause) => {
      console.error("[Customer documents] previous document cleanup failed:", cause);
    });
  }

  await writeAudit({
    actorId: session!.user.id,
    action: "DOCUMENT_UPLOADED",
    entityType: "Document",
    entityId: doc.id,
    metadata: { type: parsed.data.type, eoiId: eoi.id },
    ipAddress: getIpFromRequest(req),
  });
  return apiResponse(doc, 201);
});
