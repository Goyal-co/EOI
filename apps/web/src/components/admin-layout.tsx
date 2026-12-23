"use client";

import { AppShell, LogoutConfirmModal } from "@goyal/ui";
import {
  LayoutDashboard, Building2, Users, UserCheck, FileText,
  CheckCircle, BarChart3, ScrollText, Megaphone, BookOpen, Images, Headphones,
} from "lucide-react";
import { useSession, signOut } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useAdminCPs, useNotifications, usePendingEOIs } from "@/lib/hooks";
import { useGlobalSearch } from "@/components/use-global-search";
import { useMemo, useState } from "react";
import { useRequireRole } from "@/lib/use-require-role";
import { useQuery } from "@tanstack/react-query";

const baseSidebarItems = [
  { label: "Dashboard", href: "/admin", icon: LayoutDashboard },
  { label: "Projects", href: "/admin/projects", icon: Building2 },
  { label: "Portal Guide", href: "/admin/portal-guide", icon: BookOpen },
  { label: "Promotions", href: "/admin/promotions", icon: Images },
  { label: "Channel Partners", href: "/admin/channel-partners", icon: Users },
  { label: "Leads", href: "/admin/leads", icon: UserCheck },
  { label: "Customer EOIs", href: "/admin/eois", icon: FileText },
  { label: "Approvals", href: "/admin/approvals", icon: CheckCircle },
  { label: "Support Tickets", href: "/admin/support", icon: Headphones },
  { label: "Communications", href: "/admin/communications", icon: Megaphone },
  { label: "Audit Log", href: "/admin/audit", icon: ScrollText },
  { label: "Analytics", href: "/admin/analytics", icon: BarChart3 },
];

function useSupportUnread() {
  return useQuery({
    queryKey: ["admin", "support", "unread"],
    queryFn: async () => {
      const res = await fetch("/api/admin/support/unread-count");
      if (!res.ok) return { liveTickets: 0, unassigned: 0, unreadMessages: 0 };
      return res.json() as Promise<{ liveTickets: number; unassigned: number; unreadMessages: number }>;
    },
    refetchInterval: 15000,
  });
}

export function AdminLayout({ children }: { children: React.ReactNode }) {
  const { data: session } = useSession();
  const router = useRouter();
  const { data: notifData } = useNotifications();
  const { data: supportMeta } = useSupportUnread();
  const { data: cpsData } = useAdminCPs();
  const { data: pendingEois } = usePendingEOIs();
  const [logoutOpen, setLogoutOpen] = useState(false);
  const search = useGlobalSearch();
  const { allowed } = useRequireRole(["ADMIN", "CP_MANAGER"]);
  const isFullAdmin = session?.user?.role === "ADMIN";
  const profileRole = isFullAdmin ? "Administrator" : "CP Manager";
  const pendingCps = Array.isArray(cpsData)
    ? cpsData.filter((cp: { status?: string }) => cp.status === "PENDING").length
    : 0;
  const pendingEoiCount = Array.isArray(pendingEois) ? pendingEois.length : 0;

  const sidebarItems = useMemo(
    () =>
      baseSidebarItems.map((item) => {
        if (item.href === "/admin/support") {
          return { ...item, badge: supportMeta?.liveTickets || undefined };
        }
        if (item.href === "/admin/channel-partners") {
          return { ...item, badge: pendingCps || undefined };
        }
        if (item.href === "/admin/approvals") {
          return { ...item, badge: pendingEoiCount || undefined };
        }
        return item;
      }),
    [supportMeta?.liveTickets, pendingCps, pendingEoiCount],
  );

  if (!allowed) return <div className="min-h-screen bg-background" />;

  return (
    <>
      <AppShell
        sidebar={{
          items: sidebarItems,
          title: "",
          subtitle: "Admin Portal",
          profile: {
            name: session?.user?.name || (isFullAdmin ? "Admin" : "CP Manager"),
            role: profileRole,
          },
          onSettingsClick: () => router.push(isFullAdmin ? "/admin/settings" : "/admin/account"),
          settingsLabel: isFullAdmin ? "Settings" : "My account",
          onLogout: () => setLogoutOpen(true),
        }}
        navbar={{
          searchPlaceholder: "Search projects, partners, leads, EOIs...",
          searchQuery: search.query,
          onSearchChange: search.setQuery,
          searchResults: search.results,
          onSearchSelect: search.onSelect,
          notificationCount: notifData?.unreadCount || 0,
          onNotificationsClick: () => router.push("/admin/notifications"),
          profileName: session?.user?.name || (isFullAdmin ? "Admin" : "CP Manager"),
          profileRole,
          onProfileClick: () => router.push("/admin/account"),
          onQuickAction: () => router.push("/admin/projects"),
          quickActionLabel: "Add Project",
        }}
      >
        {children}
      </AppShell>

      <LogoutConfirmModal
        open={logoutOpen}
        onOpenChange={setLogoutOpen}
        onConfirm={() => signOut({ callbackUrl: "/login" })}
      />
    </>
  );
}
