import { withAuth, apiError, apiResponse, withApiRoute } from "@/lib/api";
import { DocumentService } from "@/lib/services/document";
import { rateLimitAsync, getClientIp } from "@/lib/rate-limit";
import { inferMimeType } from "@/lib/uploads/client-upload";
import type { DocumentType, UserRole } from "@goyal/types";

export const runtime = "nodejs";
export const maxDuration = 300;

const ADMIN_UPLOAD_LIMIT = 100;
const ADMIN_UPLOAD_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_UPLOAD_LIMIT = 30;
const DEFAULT_UPLOAD_WINDOW_MS = 60 * 60 * 1000;

export const POST = withApiRoute("uploads.create", async (req: Request) => {
  const { error, session } = await withAuth();
  if (error) return error;

  const role = session!.user.role as UserRole;
  const ip = getClientIp(req);
  const isAdmin = role === "ADMIN" || role === "CP_MANAGER";
  const limited = await rateLimitAsync(
    isAdmin ? `upload:admin:${session!.user.id}` : `upload:${ip}`,
    isAdmin ? ADMIN_UPLOAD_LIMIT : DEFAULT_UPLOAD_LIMIT,
    isAdmin ? ADMIN_UPLOAD_WINDOW_MS : DEFAULT_UPLOAD_WINDOW_MS,
  );
  if (!limited.ok) {
    return apiError("Too many upload requests. Wait a few minutes, then upload again.", 429);
  }

  const form = await req.formData();
  const file = form.get("file");
  const type = String(form.get("type") || "") as DocumentType;
  if (!(file instanceof File) || !type) {
    return apiError("Choose a file to upload, then try again.", 400);
  }

  if (!DocumentService.canRoleUploadType(role, type)) {
    return apiError("You cannot upload this document type from your partner account. Use a PDF, JPEG, or PNG for EOI documents and cancelled cheques.", 403);
  }

  const mimeType = inferMimeType(file);
  const validationError = DocumentService.validateFile(type, mimeType, file.size);
  if (validationError) return apiError(validationError);

  const folder = DocumentService.getScopedFolder(role, session!.user.id, type);
  const body = Buffer.from(await file.arrayBuffer());
  let stored: Awaited<ReturnType<typeof DocumentService.uploadBuffer>>;
  try {
    stored = await DocumentService.uploadBuffer({
      fileName: file.name,
      mimeType,
      folder,
      body,
      size: file.size,
    });
  } catch (cause) {
    console.error("[uploads] storage write failed:", cause);
    return apiError("File storage is unavailable right now. Try uploading the file again in a moment.", 503, "STORAGE_UNAVAILABLE");
  }

  return apiResponse({
    fileUrl: stored.fileUrl,
    fileName: file.name,
    fileSize: file.size,
    mimeType,
    key: stored.key,
  });
});
