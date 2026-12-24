"use client";

import { useRouter } from "next/navigation";
import {
  StatCard, ProjectCard, ChartCard, LoadingSkeleton, EmptyState, PageHeader,
} from "@goyal/ui";
import {
  Users, UserCheck, FileText, CheckCircle, XCircle, TrendingUp, Bell,
  Clock, FileEdit, Upload, AlertCircle, UserPlus, BookOpen,
} from "lucide-react";
import { useAdminOverview } from "@/lib/hooks";

interface OverviewData {
  stats: {
    totalCPs: { value: number; growth: number };
    pendingCPs: { value: number; growth: number };
    totalLeads: { value: number; growth: number };
    totalEOIs: { value: number; growth: number };
    approvedEOIs: { value: number; growth: number };
    rejectedEOIs: { value: number; growth: number };
    submittedEOIs: { value: number; growth: number };
    draftEOIs: { value: number; growth: number };
    confirmationPending: { value: number; growth: number };
    chequeUploaded: { value: number; growth: number };
    chequeMissing: { value: number; growth: number };
    closures: { value: number; growth: number };
    leadOnlyTotal: { value: number; growth: number };
    leadOnlyPending: { value: number; growth: number };
    leadOnlyConfirmed: { value: number; growth: number };
    eoiLeadsTotal: { value: number; growth: number };
  };
  pendingApprovals: number;
  projectPerformance: Array<{
    id: string;
    name: string;
    location: string;
    eoiStatus: string;
    bannerUrl?: string;
    totalLeads: number;
    totalEois: number;
    leadOnlyCount?: number;
    eoiLeadCount?: number;
    totalClosures: number;
    conversionRate: number;
  }>;
  charts: {
    eoiTrend: Array<{ name: string; value: number }>;
    leadDistribution: Array<{ name: string; value: number }>;
    approvalRatio: Array<{ name: string; value: number }>;
  };
}

const statConfig = [
  { key: "totalCPs" as const, title: "Channel Partners", icon: Users },
  { key: "pendingCPs" as const, title: "Pending CPs", icon: Clock },
  { key: "totalLeads" as const, title: "Total Leads", icon: UserCheck },
  { key: "leadOnlyTotal" as const, title: "Lead Total", icon: UserPlus },
  { key: "leadOnlyPending" as const, title: "Lead Pending", icon: Clock },
  { key: "leadOnlyConfirmed" as const, title: "Lead Confirmed", icon: CheckCircle },
  { key: "confirmationPending" as const, title: "Confirmation Pending", icon: Clock },
  { key: "draftEOIs" as const, title: "Draft EOIs", icon: FileEdit },
  { key: "totalEOIs" as const, title: "Total EOIs", icon: FileText },
  { key: "chequeUploaded" as const, title: "Cheque Uploaded", icon: Upload },
  { key: "chequeMissing" as const, title: "Cheque Missing", icon: AlertCircle },
  { key: "approvedEOIs" as const, title: "Approved EOIs", icon: CheckCircle },
  { key: "rejectedEOIs" as const, title: "Rejected EOIs", icon: XCircle },
  { key: "closures" as const, title: "Bookings", icon: TrendingUp },
];

function getStatRoute(key: string): string {
  if (key === "totalCPs") return "/admin/channel-partners";
  if (key === "pendingCPs") return "/admin/channel-partners?tab=pending";
  if (key === "totalLeads") return "/admin/leads";
  if (key === "leadOnlyTotal") return "/admin/leads?intent=LEAD_ONLY";
  if (key === "leadOnlyPending") return "/admin/leads?intent=LEAD_ONLY&journey=CONFIRMATION_PENDING";
  if (key === "leadOnlyConfirmed") return "/admin/leads?intent=LEAD_ONLY&journey=LEAD_CONFIRMED";
  if (key === "confirmationPending") return "/admin/leads?journey=CONFIRMATION_PENDING";
  if (key === "draftEOIs") return "/admin/eois?status=DRAFT";
  if (key === "totalEOIs") return "/admin/eois";
  if (key === "chequeUploaded") return "/admin/eois?cheque=uploaded";
  if (key === "chequeMissing") return "/admin/eois?cheque=missing";
  if (key === "approvedEOIs") return "/admin/eois?status=APPROVED";
  if (key === "rejectedEOIs") return "/admin/eois?status=REJECTED";
  if (key === "closures") return "/admin/leads?journey=BOOKED";
  return "/admin/approvals";
}

export default function AdminDashboardPage() {
  const router = useRouter();
  const { data, isLoading, error } = useAdminOverview();
  const overview = data as OverviewData | undefined;

  if (isLoading) {
    return (
      <div className="space-y-6">
        <LoadingSkeleton rows={2} />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <LoadingSkeleton key={i} rows={3} />
          ))}
        </div>
      </div>
    );
  }

  if (error || !overview) {
    return (
      <div>
        <EmptyState title="Failed to load dashboard" description="Please refresh the page or try again later." />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard Overview"
        description="Real-time snapshot of your EOI platform"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => router.push("/admin/portal-guide")}
              className="flex items-center gap-2 rounded-lg bg-blue-50 px-4 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100 transition-colors"
            >
              <BookOpen className="h-4 w-4" />
              Portal Guide videos
            </button>
            {overview.pendingApprovals > 0 ? (
              <button
                type="button"
                onClick={() => router.push("/admin/approvals")}
                className="flex items-center gap-2 rounded-lg bg-amber-50 px-4 py-2 text-sm font-medium text-amber-700 hover:bg-amber-100 transition-colors"
              >
                <Bell className="h-4 w-4" />
                {overview.pendingApprovals} EOI{overview.pendingApprovals === 1 ? "" : "s"} waiting review
              </button>
            ) : null}
            {overview.stats.pendingCPs.value > 0 ? (
              <button
                type="button"
                onClick={() => router.push("/admin/channel-partners?tab=pending")}
                className="flex items-center gap-2 rounded-lg bg-navy/5 px-4 py-2 text-sm font-medium text-navy hover:bg-navy/10 transition-colors"
              >
                <Users className="h-4 w-4" />
                {overview.stats.pendingCPs.value} Pending CP{overview.stats.pendingCPs.value === 1 ? "" : "s"}
              </button>
            ) : null}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        {[
          {
            title: "Pending partner approvals",
            value: overview.stats.pendingCPs.value,
            href: "/admin/channel-partners?tab=pending",
            hint: "Review registrations waiting for access",
          },
          {
            title: "EOIs waiting review",
            value: overview.pendingApprovals,
            href: "/admin/approvals",
            hint: "Approve, reject, or request a correction",
          },
          {
            title: "Cheque missing",
            value: overview.stats.chequeMissing.value,
            href: "/admin/eois?cheque=missing",
            hint: "EOIs waiting review without a cheque upload",
          },
          {
            title: "Draft EOIs",
            value: overview.stats.draftEOIs.value,
            href: "/admin/eois?status=DRAFT",
            hint: "Forms started but not submitted",
          },
        ].map((item) => (
          <button
            key={item.title}
            type="button"
            onClick={() => router.push(item.href)}
            className="rounded-xl border border-border bg-white p-4 text-left shadow-sm transition hover:border-navy/20 hover:shadow-md"
          >
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{item.title}</p>
            <p className="mt-2 text-2xl font-semibold text-foreground">{item.value}</p>
            <p className="mt-1 text-xs text-muted-foreground">{item.hint}</p>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {statConfig.map(({ key, title, icon: Icon }) => (
          <StatCard
            key={key}
            title={title}
            value={overview.stats[key]?.value ?? 0}
            icon={Icon}
            growth={overview.stats[key]?.growth}
            onClick={() => router.push(getStatRoute(key))}
          />
        ))}
      </div>

      <div>
        <h2 className="text-lg font-semibold text-foreground mb-4">Project Performance</h2>
        {overview.projectPerformance.length === 0 ? (
          <EmptyState title="No active projects" description="Add a project to see performance metrics." />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {overview.projectPerformance.map((project) => (
              <ProjectCard
                key={project.id}
                name={project.name}
                location={project.location}
                imageUrl={project.bannerUrl}
                eoiStatus={project.eoiStatus}
                totalLeads={project.totalLeads}
                totalEois={project.totalEois}
                leadOnlyCount={project.leadOnlyCount}
                eoiLeadCount={project.eoiLeadCount}
                totalClosures={project.totalClosures}
                conversionRate={project.conversionRate}
                onViewDetails={() => router.push(`/admin/projects?id=${encodeURIComponent(project.id)}`)}
              />
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <ChartCard title="EOI Trend (7 Days)" type="line" data={overview.charts.eoiTrend} />
        <ChartCard title="Lead Distribution by Project" type="bar" data={overview.charts.leadDistribution} />
        <ChartCard title="Approval Ratio" type="pie" data={overview.charts.approvalRatio} />
      </div>
    </div>
  );
}
