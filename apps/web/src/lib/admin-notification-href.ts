export function adminNotificationHref(notification: {
  type?: string | null;
  entityType?: string | null;
  entityId?: string | null;
}): string | null {
  const entityType = (notification.entityType || "").toUpperCase();
  const type = (notification.type || "").toUpperCase();
  const entityId = notification.entityId?.trim();

  if (entityType === "EOI" || type.includes("EOI")) {
    return entityId ? `/admin/eois?id=${encodeURIComponent(entityId)}` : "/admin/approvals";
  }
  if (entityType === "SUPPORTTICKET" || type.includes("SUPPORT")) {
    return entityId ? `/admin/support?id=${encodeURIComponent(entityId)}` : "/admin/support";
  }
  if (entityType === "CHANNELPARTNER" || type.includes("CP_") || type.includes("PARTNER")) {
    if (entityId) return `/admin/channel-partners?id=${encodeURIComponent(entityId)}`;
    return type.includes("REGISTER") ? "/admin/channel-partners?tab=pending" : "/admin/channel-partners";
  }
  if (entityType === "LEAD" || entityType === "LEADIDENTITY" || type.includes("LEAD")) {
    return entityId ? `/admin/leads?q=${encodeURIComponent(entityId)}` : "/admin/leads";
  }
  if (entityType === "EOIANNOUNCEMENT" || type.includes("ANNOUNCEMENT")) {
    return "/admin/communications";
  }
  if (entityType === "PROJECT" || type.includes("PROJECT")) {
    return entityId ? `/admin/projects?q=${encodeURIComponent(entityId)}` : "/admin/projects";
  }
  return null;
}
