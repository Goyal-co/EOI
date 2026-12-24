import { prisma } from "@goyal/db";
import { partnerEoiDocumentSchema } from "@goyal/types";
import {
  withPartnerAuth,
  apiResponse,
  apiError,
  requireApprovedCP,
  withApiRoute,
} from "@/lib/api";
import { eoiScopeWhere } from "@/lib/partner-scope";
import { DocumentService } from "@/lib/services/document";

const EDITABLE = ["PENDING_SUBMISSION", "DRAFT", "CORRECTION_REQUESTED"] as const;

export const POST = withApiRoute("partner.eois.documents.create", async (
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) => {
  const { error, session } = await withPartnerAuth();
  if (error) return error;
  const cpError = await requireApprovedCP(session!);
  if (cpError) return cpError;

  const { id } = await params;
  const body = await req.json().catch(() => null);
  const parsed = partnerEoiDocumentSchema.safeParse(body);
  if (!parsed.success) return apiError(parsed.error.errors[0]?.message || "The document details could not be read. Upload the file again.");

  const eoi = await prisma.eOI.findFirst({
    where: { id, cpId: session!.user.cpId!, ...eoiScopeWhere(session!) },
    select: { id: true, filledBy: true, status: true },
  });
  if (!eoi) return apiError("This EOI was not found on your partner account. Refresh My EOIs and open it again.", 404);
  if (eoi.filledBy !== "CP") {
    return apiError("Documents can only be uploaded when this project uses Channel Partner EOI submission. Ask the customer to complete their EOI form instead.", 400);
  }
  if (!EDITABLE.includes(eoi.status as (typeof EDITABLE)[number])) {
    return apiError("This EOI can only be updated while it is pending submission or awaiting correction.", 400);
  }

  const role = session!.user.role;
  if (!DocumentService.isOwnedUpload(parsed.data.fileUrl, role, session!.user.id)) {
    return apiError("Upload this document from your own account before saving it.", 403);
  }
  const stored = await DocumentService.objectExists(parsed.data.fileUrl);
  if (!stored) {
    return apiError("The uploaded file is missing from storage. Upload the document again.", 400);
  }

  const mime =
    parsed.data.mimeType ||
    DocumentService.mimeTypeFromFileName(parsed.data.fileName) ||
    "application/octet-stream";
  const validationError = DocumentService.validateFile(
    parsed.data.type,
    mime,
    parsed.data.fileSize ?? 0,
  );
  if (validationError) return apiError(validationError);

  const previous = await prisma.document.findMany({
    where: { eoiId: eoi.id, type: parsed.data.type },
    select: { id: true, fileUrl: true },
  });
  const doc = await prisma.document.create({
    data: {
      eoiId: eoi.id,
      cpId: session!.user.cpId!,
      type: parsed.data.type,
      fileName: parsed.data.fileName,
      fileUrl: parsed.data.fileUrl,
      fileSize: parsed.data.fileSize,
      mimeType: mime,
    },
  });
  for (const prior of previous) {
    if (prior.fileUrl === doc.fileUrl) {
      await prisma.document.delete({ where: { id: prior.id } }).catch(() => undefined);
      continue;
    }
    await DocumentService.deleteDocument(prior.id).catch((cause) => {
      console.error("[Partner EOI documents] previous document cleanup failed:", cause);
    });
  }

  if (parsed.data.type === "CHEQUE") {
    await prisma.eOI.update({
      where: { id: eoi.id },
      data: { chequeUploaded: true },
    });
  }

  return apiResponse(doc, 201);
});
