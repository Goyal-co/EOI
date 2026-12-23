import { prisma } from "@goyal/db";
import { withAuth, apiResponse, apiError, withApiRoute } from "@/lib/api";
import { DocumentService } from "@/lib/services/document";
import { streamInlineFile, wantsInlinePreview } from "@/lib/files/stream-download";

export const GET = withApiRoute("customer.documents.id.download.get", async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { error, session } = await withAuth(["CUSTOMER"]);
  if (error) return error;

  const { id } = await params;

  const document = await prisma.document.findUnique({
    where: { id },
    include: { eoi: { include: { customer: true, lead: true } } },
  });
  if (!document) return apiError("Document not found", 404);
  const sessionEmail = (session!.user.email || "").trim().toLowerCase();
  const lead = document.eoi?.lead;
  const emailOwnsUnlinkedLead = Boolean(
    lead
    && !document.eoi?.customerId
    && (lead.confirmationStatus === "ACCEPTED" || (lead.confirmationStatus === null && lead.intentType === "EOI"))
    && sessionEmail
    && lead.customerEmail.trim().toLowerCase() === sessionEmail,
  );
  if (document.eoi?.customer?.userId !== session!.user.id && !emailOwnsUnlinkedLead) {
    return apiError("Forbidden", 403);
  }

  if (wantsInlinePreview(req)) {
    return streamInlineFile(document.fileUrl, document.fileName, document.mimeType);
  }

  const downloadUrl = await DocumentService.getPresignedDownloadUrl(document.fileUrl);

  return apiResponse({
    downloadUrl,
    fileName: document.fileName,
    mimeType: document.mimeType,
    type: document.type,
  });
});
