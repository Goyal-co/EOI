import { auth } from "@goyal/auth";
import { prisma } from "@goyal/db";
import { apiError, withApiRoute } from "@/lib/api";
import { DocumentService } from "@/lib/services/document";
import { getS3Prefix } from "@/lib/storage/s3";
import { eoiScopeWhere } from "@/lib/partner-scope";

export const runtime = "nodejs";

const PUBLIC_FOLDERS = new Set([
  "banner",
  "gallery",
  "brochure",
  "floor_plan",
  "floor-plan",
  "floorplan",
  "creative",
  "creatives",
  "walkthrough",
  "location",
  "cost_sheet",
  "cost-sheet",
]);

const ROLE_FOLDERS = new Set(["admin", "cp_manager", "customer", "channel_partner", "cp_team_member"]);

function isPublicAssetKey(key: string): boolean {
  const parts = key.split("/").map((p) => p.toLowerCase()).filter(Boolean);
  const prefix = getS3Prefix().toLowerCase();
  const offset = parts[0] === prefix ? 1 : 0;
  const owner = parts[offset];
  const folder = parts[offset + 2];
  if ((owner === "admin" || owner === "cp_manager") && folder && PUBLIC_FOLDERS.has(folder)) {
    return true;
  }
  return false;
}

function isSafeObjectKey(key: string): boolean {
  if (!key || key.includes("..") || key.startsWith("/") || key.includes("\\")) return false;
  const prefix = getS3Prefix();
  if (key.startsWith(`${prefix}/`)) return true;
  const first = key.split("/")[0]?.toLowerCase();
  return ROLE_FOLDERS.has(first);
}

function canReadKey(
  key: string,
  session: { user?: { id?: string; role?: string } } | null,
): boolean {
  if (isPublicAssetKey(key)) return true;
  const role = session?.user?.role;
  const userId = session?.user?.id;
  if (!role || !userId) return false;
  if (role === "ADMIN" || role === "CP_MANAGER") return true;
  const roleFolder = role.toLowerCase();
  const prefix = getS3Prefix();
  return (
    key.startsWith(`${prefix}/${roleFolder}/${userId}/`)
    || key.startsWith(`${roleFolder}/${userId}/`)
  );
}

async function canReadLinkedDocument(
  key: string,
  session: { user?: { id?: string; role?: string; email?: string | null; cpId?: string | null } } | null,
): Promise<boolean> {
  const role = session?.user?.role;
  const userId = session?.user?.id;
  if (!role || !userId || !session) return false;
  const fileName = key.split("/").pop();
  if (!fileName) return false;

  const supportMessages = await prisma.supportMessage.findMany({
    where: { attachmentUrl: { contains: fileName }, internal: false },
    take: 20,
    select: { attachmentUrl: true, ticket: { select: { cpId: true } } },
  });
  const linkedSupport = supportMessages.filter((message) => {
    const stored = DocumentService.extractKey(message.attachmentUrl || "");
    return stored === key || stored.endsWith(`/${key}`) || key.endsWith(`/${stored}`);
  });
  if (
    linkedSupport.length
    && (role === "CHANNEL_PARTNER" || role === "CP_TEAM_MEMBER")
    && session.user?.cpId
    && linkedSupport.some((message) => message.ticket.cpId === session.user?.cpId)
  ) {
    return true;
  }

  const documents = await prisma.document.findMany({
    where: { fileUrl: { contains: fileName } },
    take: 20,
    select: {
      fileUrl: true,
      eoi: {
        select: {
          cpId: true,
          customer: { select: { userId: true } },
          lead: { select: { customerEmail: true, customerMobile: true, customerId: true, confirmationStatus: true, teamMemberId: true } },
        },
      },
    },
  });
  const linked = documents.filter((doc) => {
    const stored = DocumentService.extractKey(doc.fileUrl);
    return stored === key || stored.endsWith(`/${key}`) || key.endsWith(`/${stored}`);
  });
  if (!linked.length) return false;

  if (role === "CUSTOMER") {
    const email = (session.user?.email || "").trim().toLowerCase();
    const customer = email
      ? await prisma.customer.findUnique({ where: { userId }, select: { mobile: true } })
      : null;
    const mobile = (customer?.mobile || "").trim();
    return linked.some((doc) => {
      if (doc.eoi?.customer?.userId === userId) return true;
      const lead = doc.eoi?.lead;
      if (!lead || lead.customerId) return false;
      if (!(lead.confirmationStatus === "ACCEPTED" || lead.confirmationStatus === null)) return false;
      if (!email || lead.customerEmail.trim().toLowerCase() !== email) return false;
      return !mobile || !lead.customerMobile || lead.customerMobile === mobile;
    });
  }

  if (role === "CHANNEL_PARTNER" || role === "CP_TEAM_MEMBER") {
    const cpId = session.user?.cpId;
    if (!cpId) return false;
    const eoiIds = await prisma.eOI.findMany({
      where: {
        cpId,
        ...eoiScopeWhere(session as never),
        documents: { some: { fileUrl: { contains: fileName } } },
      },
      select: { documents: { select: { fileUrl: true } } },
    });
    return eoiIds.some((eoi) => eoi.documents.some((doc) => {
      const stored = DocumentService.extractKey(doc.fileUrl);
      return stored === key || stored.endsWith(`/${key}`) || key.endsWith(`/${stored}`);
    }));
  }

  return false;
}

export const GET = withApiRoute("files.get", async (req: Request, { params }: { params: Promise<{ key: string[] }> }) => {
  const { key: segments } = await params;
  const key = (segments || []).map((part) => decodeURIComponent(part)).join("/");
  if (!isSafeObjectKey(key)) return apiError("This file link is not valid. Open the project again and download the file from there.", 404);

  const session = await auth();
  if (!canReadKey(key, session) && !(await canReadLinkedDocument(key, session))) {
    return apiError(
      session?.user
        ? "You do not have permission to open this file. Ask admin to check your project access."
        : "Your session expired. Sign in again, then open the file.",
      session?.user ? 403 : 401,
    );
  }

  try {
    const url = new URL(req.url);
    const disposition =
      url.searchParams.get("download") === "1" ? "attachment" : "inline";
    return await DocumentService.streamStoredFile(key, {
      fileName: key.split("/").pop() || null,
      disposition,
    });
  } catch (cause) {
    return apiError("This file is missing from storage. Ask admin to re-upload it, then try again.", 404, undefined, { cause });
  }
});
