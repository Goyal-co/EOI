import { prisma } from "@goyal/db";
import { withAuth, apiError, withApiRoute, ADMIN_STAFF_ROLES } from "@/lib/api";
import { rateLimitAsync } from "@/lib/rate-limit";
import { toCsv } from "@/lib/csv";
import { adminEoiWhere } from "@/lib/admin-eoi-filters";
import { writeAudit, getIpFromRequest } from "@/lib/services/audit";

const CP_STATUSES = ["PENDING", "APPROVED", "BLOCKED"] as const;

function csvResponse(csv: string, filename: string) {
  return new Response(`\uFEFF${csv}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

export const GET = withApiRoute("admin.export.get", async (req: Request) => {
  const { error, session } = await withAuth(ADMIN_STAFF_ROLES);
  if (error) return error;

  const limited = await rateLimitAsync(`export:${session!.user.id}`, 20, 60 * 60 * 1000);
  if (!limited.ok) return apiError("Too many export requests. Try again later.", 429);

  const { searchParams } = new URL(req.url);
  const type = searchParams.get("type") || "eois";
  const format = searchParams.get("format") || "csv";
  const q = searchParams.get("q")?.trim() || "";

  if (format !== "csv") return apiError("Only CSV export is supported", 400);
  if (!["eois", "cps", "audit"].includes(type)) return apiError("Unknown export type", 400);

  const auditExport = (count: number) =>
    writeAudit({
      actorId: session!.user.id,
      action: "DATA_EXPORTED",
      entityType: "Export",
      entityId: type,
      metadata: {
        type,
        count,
        q: q || undefined,
        status: searchParams.get("status") || undefined,
        cpId: searchParams.get("cpId") || undefined,
        projectId: searchParams.get("projectId") || undefined,
        cheque: searchParams.get("cheque") || undefined,
        action: searchParams.get("action") || undefined,
      },
      ipAddress: getIpFromRequest(req),
    });

  if (type === "cps") {
    const status = searchParams.get("status");
    const digits = q.replace(/\D/g, "");
    const cps = await prisma.channelPartner.findMany({
      where: {
        ...(status && (CP_STATUSES as readonly string[]).includes(status) ? { status: status as never } : {}),
        ...(q
          ? {
              OR: [
                { user: { name: { contains: q, mode: "insensitive" } } },
                { user: { email: { contains: q, mode: "insensitive" } } },
                { companyName: { contains: q, mode: "insensitive" } },
                { reraNumber: { contains: q, mode: "insensitive" } },
                { city: { contains: q, mode: "insensitive" } },
                { mobile: { contains: q } },
                ...(digits.length >= 4 ? [{ mobile: { contains: digits } }] : []),
              ],
            }
          : {}),
      },
      include: {
        user: { select: { name: true, email: true } },
        _count: { select: { leads: true, eois: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const csv = toCsv(
      ["Name", "Email", "Mobile", "Company", "RERA", "City", "Status", "Leads", "EOIs", "Registered"],
      cps.map((cp) => [
        cp.user.name,
        cp.user.email,
        cp.mobile,
        cp.companyName,
        cp.reraNumber,
        cp.city,
        cp.status,
        cp._count.leads,
        cp._count.eois,
        cp.createdAt.toISOString(),
      ]),
    );
    await auditExport(cps.length);
    return csvResponse(csv, `channel-partners-${Date.now()}.csv`);
  }

  if (type === "audit") {
    const action = searchParams.get("action")?.trim() || "";
    const logs = await prisma.auditLog.findMany({
      where: {
        ...(action ? { action } : {}),
        ...(q
          ? {
              OR: [
                { action: { contains: q, mode: "insensitive" } },
                { entityType: { contains: q, mode: "insensitive" } },
                { entityId: { contains: q, mode: "insensitive" } },
                { actor: { name: { contains: q, mode: "insensitive" } } },
                { actor: { email: { contains: q, mode: "insensitive" } } },
              ],
            }
          : {}),
      },
      include: { actor: { select: { name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      take: 5000,
    });
    const csv = toCsv(
      ["When", "Actor", "Actor email", "Action", "Entity type", "Entity ID", "IP address", "Details"],
      logs.map((log) => [
        log.createdAt.toISOString(),
        log.actor?.name || log.actor?.email || "System",
        log.actor?.email || "",
        log.action,
        log.entityType,
        log.entityId,
        log.ipAddress || "",
        log.metadata ? JSON.stringify(log.metadata) : "",
      ]),
    );
    await auditExport(logs.length);
    return csvResponse(csv, `audit-${Date.now()}.csv`);
  }

  const eois = await prisma.eOI.findMany({
    where: adminEoiWhere({
      status: searchParams.get("status"),
      cpId: searchParams.get("cpId"),
      projectId: searchParams.get("projectId"),
      cheque: searchParams.get("cheque"),
      q,
    }),
    include: {
      lead: { select: { customerName: true, customerEmail: true, customerMobile: true, leadId: true, journeyStatus: true } },
      project: { select: { name: true } },
      cp: { include: { user: { select: { name: true } } } },
    },
    orderBy: { createdAt: "desc" },
  });

  const csv = toCsv(
    ["Reference", "Lead ID", "Customer", "Email", "Mobile", "Project", "CP", "EOI Status", "Journey", "Cheque", "Submitted"],
    eois.map((e) => [
      e.referenceNumber,
      e.lead.leadId,
      e.lead.customerName,
      e.lead.customerEmail,
      e.lead.customerMobile,
      e.project.name,
      e.cp.user.name,
      e.status,
      e.lead.journeyStatus,
      e.chequeUploaded ? "Uploaded" : "Missing",
      e.submittedAt?.toISOString() || "",
    ]),
  );
  await auditExport(eois.length);
  return csvResponse(csv, `eois-${Date.now()}.csv`);
});
