import { describe, expect, it } from "vitest";
import { adminNotificationHref } from "./admin-notification-href";

describe("adminNotificationHref", () => {
  it("opens the matching EOI drawer", () => {
    expect(adminNotificationHref({ entityType: "EOI", entityId: "eoi-1" })).toBe("/admin/eois?id=eoi-1");
  });

  it("sends new CP registrations to the pending tab", () => {
    expect(adminNotificationHref({ type: "CP_REGISTERED" })).toBe("/admin/channel-partners?tab=pending");
  });

  it("opens support tickets and lead history", () => {
    expect(adminNotificationHref({ entityType: "SupportTicket", entityId: "t1" })).toBe("/admin/support?id=t1");
    expect(adminNotificationHref({ entityType: "Lead", entityId: "lead-9" })).toBe("/admin/leads?q=lead-9");
  });
});
