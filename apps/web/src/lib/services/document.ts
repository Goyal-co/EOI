import { prisma } from "@goyal/db";
import type { DocumentType } from "@goyal/types";
import type { UserRole } from "@goyal/types";
import { getStorageMode, isBlobUrl } from "@/lib/storage/provider";
import {
  blobObjectExists,
  blobGetDownloadUrl,
  blobDelete,
} from "@/lib/storage/vercel-blob";
import { appFileUrl, getS3Bucket, s3DeleteObject, s3GetObject, s3HeadObject, s3PutObject, withS3Prefix } from "@/lib/storage/s3";

function bucketName() {
  return getS3Bucket();
}

const REGISTRATION_DOC_TYPES = new Set(["RERA_CERT", "PAN", "GST_CERT", "CHEQUE"]);

const BLOCKED_UPLOAD_MIME = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "application/javascript",
  "text/javascript",
  "application/x-msdownload",
  "application/x-msdos-program",
  "application/x-sh",
  "application/x-bat",
]);

const ALLOWED_TYPES: Record<string, string[]> = {
  CHEQUE: ["image/jpeg", "image/png", "application/pdf"],
  PAN: ["image/jpeg", "image/png", "application/pdf"],
  AADHAAR: ["image/jpeg", "image/png", "application/pdf"],
  EOI_DOCUMENT: ["image/jpeg", "image/png", "application/pdf"],
  RERA_CERT: ["application/pdf"],
  GST_CERT: ["application/pdf"],
  VISITING_CARD: ["image/jpeg", "image/png", "application/pdf"],
  BROCHURE: ["application/pdf"],
  COST_SHEET: ["application/pdf"],
  FLOOR_PLAN: ["image/jpeg", "image/png", "application/pdf"],
  BANNER: ["image/jpeg", "image/png", "image/webp"],
  GALLERY: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  CREATIVE: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
  WALKTHROUGH: ["video/mp4", "video/webm", "video/quicktime"],
  LOCATION: ["image/jpeg", "image/png", "image/webp"],
};

const ROLE_ALLOWED_DOC_TYPES: Record<UserRole, DocumentType[]> = {
  CUSTOMER: ["CHEQUE", "PAN", "AADHAAR"],
  CHANNEL_PARTNER: ["RERA_CERT", "GST_CERT", "CHEQUE", "PAN", "VISITING_CARD", "EOI_DOCUMENT", "GALLERY", "SUPPORT_MEDIA"],
  CP_TEAM_MEMBER: ["CHEQUE", "EOI_DOCUMENT", "GALLERY", "SUPPORT_MEDIA"],
  ADMIN: ["BROCHURE", "COST_SHEET", "FLOOR_PLAN", "BANNER", "GALLERY", "CREATIVE", "WALKTHROUGH", "LOCATION", "SUPPORT_MEDIA"],
  CP_MANAGER: ["BROCHURE", "COST_SHEET", "FLOOR_PLAN", "BANNER", "GALLERY", "CREATIVE", "WALKTHROUGH", "LOCATION", "SUPPORT_MEDIA"],
};

export const MAX_FILE_SIZE = 10 * 1024 * 1024;

const MAX_SIZE_BY_TYPE: Partial<Record<DocumentType, number>> = {
  BROCHURE: 20 * 1024 * 1024,
  FLOOR_PLAN: 20 * 1024 * 1024,
  WALKTHROUGH: 100 * 1024 * 1024,
  SUPPORT_MEDIA: 100 * 1024 * 1024,
};

function isSupportMediaMime(mimeType: string): boolean {
  const mime = mimeType.toLowerCase();
  if (mime === "image/svg+xml" || mime.includes("xml") || mime.includes("html")) return false;
  return mime.startsWith("image/") || mime.startsWith("video/") || mime.startsWith("audio/");
}

export function getMaxFileSizeForType(type: DocumentType): number {
  return MAX_SIZE_BY_TYPE[type] ?? MAX_FILE_SIZE;
}

export class DocumentService {
  static sanitizeFileName(fileName: string): string {
    return fileName.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.+/g, ".").slice(0, 200);
  }

  static mimeTypeFromFileName(fileName: string | null | undefined): string | null {
    if (!fileName) return null;
    const name = fileName.toLowerCase().split("?")[0];
    if (name.endsWith(".mp4")) return "video/mp4";
    if (name.endsWith(".webm")) return "video/webm";
    if (name.endsWith(".mov") || name.endsWith(".qt")) return "video/quicktime";
    if (name.endsWith(".png")) return "image/png";
    if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
    if (name.endsWith(".webp")) return "image/webp";
    if (name.endsWith(".gif")) return "image/gif";
    if (name.endsWith(".pdf")) return "application/pdf";
    if (name.endsWith(".doc")) return "application/msword";
    if (name.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    if (name.endsWith(".xls")) return "application/vnd.ms-excel";
    if (name.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    if (name.endsWith(".txt")) return "text/plain";
    if (name.endsWith(".csv")) return "text/csv";
    if (name.endsWith(".heic")) return "image/heic";
    if (name.endsWith(".heif")) return "image/heif";
    if (name.endsWith(".webp")) return "image/webp";
    if (name.endsWith(".bmp")) return "image/bmp";
    if (name.endsWith(".zip")) return "application/zip";
    return null;
  }

  static async deleteStoredFile(fileUrl: string): Promise<void> {
    if (!fileUrl) return;
    if (isBlobUrl(fileUrl)) {
      await blobDelete(fileUrl);
      return;
    }
    await this.deleteS3Keys(fileUrl);
  }

  /**
   * Keys to try in S3. Newer rows are stored under S3_PREFIX (default `eoi/`);
   * older DB URLs may omit that folder. Try the prefixed key first.
   */
  static storageKeys(fileUrl: string): string[] {
    const extracted = this.extractKey(fileUrl).replace(/^\/+/, "");
    if (!extracted) return [];
    const prefixed = withS3Prefix(extracted);
    return prefixed === extracted ? [extracted] : [prefixed, extracted];
  }

  private static async deleteS3Keys(fileUrl: string): Promise<void> {
    const keys = this.storageKeys(fileUrl);
    await Promise.all(keys.map((key) => s3DeleteObject(key)));
  }

  private static async getS3Object(fileUrl: string) {
    const keys = this.storageKeys(fileUrl);
    let lastError: unknown;
    for (const key of keys) {
      try {
        return await s3GetObject(key);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("File not found");
  }

  static getScopedFolder(role: UserRole, userId: string, type: DocumentType): string {
    return `${role.toLowerCase()}/${userId}/${type.toLowerCase()}`;
  }

  static isOwnedUpload(fileUrl: string, role: UserRole, userId: string): boolean {
    const key = this.extractKey(fileUrl).replace(/^\/+/, "");
    if (!key || key.includes("..")) return false;
    const parts = key.split("/").filter(Boolean);
    const folder = role.toLowerCase();
    return parts.some((part, index) => part.toLowerCase() === folder && parts[index + 1] === userId);
  }

  static canRoleUploadType(role: UserRole, type: DocumentType): boolean {
    return ROLE_ALLOWED_DOC_TYPES[role]?.includes(type) ?? false;
  }

  static validateFile(type: DocumentType, mimeType: string, size: number): string | null {
    if (type === "SUPPORT_MEDIA") {
      if (!isSupportMediaMime(mimeType)) return "Upload an image, video, or audio file, then send the ticket again.";
    } else if (REGISTRATION_DOC_TYPES.has(type)) {
      const mime = (mimeType || "application/octet-stream").toLowerCase();
      if (BLOCKED_UPLOAD_MIME.has(mime) || mime.includes("html") || mime.includes("javascript")) {
        return "This file type cannot be used for registration. Choose a document, image, PDF, or spreadsheet and upload again.";
      }
    } else {
      const allowed = ALLOWED_TYPES[type];
      if (!allowed?.includes(mimeType)) {
        if (type === "EOI_DOCUMENT" || type === "AADHAAR") {
          return "Use a PDF, JPEG, or PNG file, then upload again.";
        }
        if (type === "BROCHURE" || type === "COST_SHEET") {
          return "Use a PDF file, then upload again.";
        }
        return "This file type is not allowed. Choose a supported file and upload again.";
      }
    }
    const maxSize = getMaxFileSizeForType(type);
    if (size <= 0 || size > maxSize) {
      const limitMb = Math.round(maxSize / (1024 * 1024));
      return size <= 0
        ? "The selected file is empty. Choose a different file and upload again."
        : `This file is larger than ${limitMb}MB. Choose a smaller file and upload again.`;
    }
    return null;
  }

  static async getPresignedUploadUrl(params: {
    fileName: string;
    mimeType: string;
    folder: string;
    size: number;
  }) {
    const safeName = this.sanitizeFileName(params.fileName);
    const relativeKey = `${params.folder}/${Date.now()}-${safeName}`;
    const key = withS3Prefix(relativeKey);
    return {
      mode: "s3" as const,
      uploadVia: "server" as const,
      fileUrl: appFileUrl(key),
      key,
    };
  }

  static async uploadBuffer(params: {
    fileName: string;
    mimeType: string;
    folder: string;
    body: Buffer | Uint8Array;
    size: number;
  }): Promise<{ fileUrl: string; key: string }> {
    const safeName = this.sanitizeFileName(params.fileName);
    const relativeKey = `${params.folder}/${Date.now()}-${safeName}`;
    const body = Buffer.isBuffer(params.body) ? params.body : Buffer.from(params.body);

    if (!process.env.S3_ACCESS_KEY?.trim()) {
      throw new Error("S3 credentials are required to store documents");
    }

    const key = await s3PutObject({
      key: relativeKey,
      body,
      mimeType: params.mimeType,
      size: params.size,
    });
    return { fileUrl: appFileUrl(key), key };
  }

  static extractKey(fileUrl: string): string {
    if (!fileUrl) return fileUrl;

    // Strip query string for parsing
    const urlWithoutQuery = fileUrl.split("?")[0];
    const BUCKET = bucketName();

    const apiFiles = "/api/files/";
    const apiIdx = urlWithoutQuery.indexOf(apiFiles);
    if (apiIdx !== -1) {
      return decodeURIComponent(urlWithoutQuery.slice(apiIdx + apiFiles.length));
    }

    // Path-style: endpoint/bucket/key or /bucket/key
    const bucketMarker = `/${BUCKET}/`;
    const bucketIdx = urlWithoutQuery.indexOf(bucketMarker);
    if (bucketIdx !== -1) {
      return decodeURIComponent(urlWithoutQuery.slice(bucketIdx + bucketMarker.length));
    }

    // Legacy split fallback
    const legacy = fileUrl.split(`${BUCKET}/`)[1];
    if (legacy) return decodeURIComponent(legacy.split("?")[0]);

    // Virtual-hosted: bucket.s3.region.amazonaws.com/key
    try {
      const parsed = new URL(urlWithoutQuery);
      const host = parsed.hostname;
      if (host.startsWith(`${BUCKET}.`) || host === `${BUCKET}.s3.amazonaws.com`) {
        return decodeURIComponent(parsed.pathname.replace(/^\//, ""));
      }
      // Generic S3 path after hostname
      if (host.includes("s3") && parsed.pathname.length > 1) {
        const path = parsed.pathname.replace(/^\//, "");
        if (path.startsWith(`${BUCKET}/`)) {
          return decodeURIComponent(path.slice(BUCKET.length + 1));
        }
        return decodeURIComponent(path);
      }
    } catch {
      // not a valid URL — fall through
    }

    // Relative or bare key
    if (!urlWithoutQuery.includes("://")) {
      return decodeURIComponent(urlWithoutQuery.replace(/^\//, ""));
    }

    return decodeURIComponent(urlWithoutQuery);
  }

  static isPrivateStorageUrl(fileUrl: string): boolean {
    if (!fileUrl) return false;
    if (fileUrl.includes("/api/files/")) return true;
    if (fileUrl.startsWith("/")) return false;
    if (isBlobUrl(fileUrl)) return true;
    if (fileUrl.startsWith("http://localhost") && !fileUrl.includes(bucketName())) return false;
    return (
      fileUrl.includes(bucketName())
      || !!process.env.S3_ENDPOINT && fileUrl.startsWith(process.env.S3_ENDPOINT)
      || /\.s3[.-]/.test(fileUrl)
    );
  }

  static async resolveAccessibleUrl(fileUrl: string | null | undefined): Promise<string | null> {
    if (!fileUrl) return null;
    if (isBlobUrl(fileUrl)) {
      if (!process.env.BLOB_READ_WRITE_TOKEN) return fileUrl;
      return blobGetDownloadUrl(fileUrl);
    }
    if (fileUrl.includes("/api/files/")) return fileUrl;
    if (!this.isPrivateStorageUrl(fileUrl)) return fileUrl;
    if (!process.env.S3_ACCESS_KEY) return fileUrl;
    const key = this.storageKeys(fileUrl)[0] || this.extractKey(fileUrl);
    return `/api/files/${key.split("/").map(encodeURIComponent).join("/")}`;
  }

  static async objectExists(fileUrl: string): Promise<boolean> {
    if (isBlobUrl(fileUrl)) {
      if (!process.env.BLOB_READ_WRITE_TOKEN) return false;
      return blobObjectExists(fileUrl);
    }

    if (!process.env.S3_ACCESS_KEY) {
      if (process.env.NODE_ENV === "production" && getStorageMode() === "s3") {
        throw new Error("S3 credentials required in production");
      }
      return true;
    }
    try {
      for (const key of this.storageKeys(fileUrl)) {
        if (await s3HeadObject(key)) return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  static async getPresignedDownloadUrl(
    fileUrl: string,
    opts?: { disposition?: "inline" | "attachment" },
  ) {
    if (isBlobUrl(fileUrl)) {
      return blobGetDownloadUrl(fileUrl);
    }
    const disposition = opts?.disposition || "attachment";
    if (fileUrl.includes("/api/files/")) {
      const base = fileUrl.split("?")[0];
      return disposition === "attachment" ? `${base}?download=1` : `${base}?inline=1`;
    }
    const key = this.storageKeys(fileUrl)[0] || this.extractKey(fileUrl);
    const base = `/api/files/${key.split("/").map(encodeURIComponent).join("/")}`;
    return disposition === "attachment" ? `${base}?download=1` : `${base}?inline=1`;
  }

  static applyResponseHeaders(
    headers: Headers,
    opts?: {
      fileName?: string | null;
      mimeType?: string | null;
      disposition?: "inline" | "attachment";
    },
  ) {
    const disposition = opts?.disposition || "inline";
    if (disposition === "inline") {
      headers.delete("X-Frame-Options");
      headers.delete("Content-Security-Policy");
      headers.set("X-Frame-Options", "SAMEORIGIN");
      headers.set("Content-Security-Policy", "frame-ancestors 'self'");
    } else {
      headers.delete("X-Frame-Options");
      headers.delete("Content-Security-Policy");
    }
    const fileName = (opts?.fileName || "").replace(/"/g, "").split("/").pop()?.split("?")[0] || "";
    const hintedMime = opts?.mimeType && opts.mimeType !== "application/octet-stream"
      ? opts.mimeType
      : null;
    const mime =
      hintedMime
      || this.mimeTypeFromFileName(fileName)
      || headers.get("Content-Type")
      || "application/octet-stream";
    headers.set("Content-Type", mime);
    headers.set(
      "Content-Disposition",
      fileName ? `${disposition}; filename="${fileName}"` : disposition,
    );
    headers.set("Cache-Control", "private, max-age=60");
  }

  static async streamStoredFile(
    fileUrl: string,
    opts?: {
      fileName?: string | null;
      mimeType?: string | null;
      disposition?: "inline" | "attachment";
    },
  ) {
    const inferredName = opts?.fileName || fileUrl.split("/").pop()?.split("?")[0] || null;
    if (isBlobUrl(fileUrl)) {
      const url = await blobGetDownloadUrl(fileUrl);
      const upstream = await fetch(url);
      if (!upstream.ok) {
        throw new Error(`Blob storage returned ${upstream.status}`);
      }
      const headers = new Headers(upstream.headers);
      this.applyResponseHeaders(headers, {
        fileName: inferredName,
        mimeType: opts?.mimeType,
        disposition: opts?.disposition,
      });
      return new Response(upstream.body, { status: 200, headers });
    }
    const object = await this.getS3Object(fileUrl);
    const body = object.Body;
    if (!body) throw new Error("Empty file");
    const headers = new Headers();
    if (object.ContentType) headers.set("Content-Type", object.ContentType);
    if (object.ContentLength != null) headers.set("Content-Length", String(object.ContentLength));
    this.applyResponseHeaders(headers, {
      fileName: inferredName,
      mimeType: opts?.mimeType || object.ContentType,
      disposition: opts?.disposition,
    });
    const stream = typeof body.transformToWebStream === "function"
      ? body.transformToWebStream()
      : (body as ReadableStream);
    return new Response(stream, { headers });
  }

  static async readStoredBytes(fileUrl: string): Promise<Uint8Array> {
    if (isBlobUrl(fileUrl)) {
      const url = await blobGetDownloadUrl(fileUrl);
      const res = await fetch(url);
      if (!res.ok) throw new Error("Uploaded image could not be read");
      return new Uint8Array(await res.arrayBuffer());
    }
    const object = await this.getS3Object(fileUrl);
    if (!object.Body) throw new Error("Empty file");
    return new Uint8Array(await object.Body.transformToByteArray());
  }

  static async saveDocument(params: {
    type: DocumentType;
    fileName: string;
    fileUrl: string;
    fileSize?: number;
    mimeType?: string;
    eoiId?: string;
    cpId?: string;
    skipStorageCheck?: boolean;
  }) {
    if (!params.skipStorageCheck) {
      const exists = await this.objectExists(params.fileUrl);
      if (!exists) throw new Error("Uploaded file not found in storage");
    }

    return prisma.document.create({
      data: {
        type: params.type,
        fileName: params.fileName,
        fileUrl: params.fileUrl,
        fileSize: params.fileSize,
        mimeType: params.mimeType,
        eoiId: params.eoiId,
        cpId: params.cpId,
      },
    });
  }

  static async getDocumentsByEOI(eoiId: string) {
    return prisma.document.findMany({ where: { eoiId }, orderBy: { uploadedAt: "desc" } });
  }

  static async deleteDocument(id: string) {
    const doc = await prisma.document.findUnique({ where: { id } });
    if (!doc) return null;
    if (isBlobUrl(doc.fileUrl)) {
      await blobDelete(doc.fileUrl);
    } else {
      await this.deleteS3Keys(doc.fileUrl);
    }
    return prisma.document.delete({ where: { id } });
  }
}
