"use client";

import { ChartCard, StatCard, LoadingSkeleton, EmptyState, PageHeader, DataTable } from "@goyal/ui";
import { Users, UserCheck, FileText, TrendingUp } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAdminOverview, useAdminProjects, useAdminCPs } from "@/lib/hooks";

interface OverviewData {
  stats: {
    totalCPs: { value: number; growth: number };
    totalLeads: { value: number; growth: number };
    totalEOIs: { value: number; growth: number };
    approvedEOIs: { value: number; growth: number };
    rejectedEOIs: { value: number; growth: number };
    closures: { value: number; growth: number };
  };
  pendingApprovals: number;
  charts: {
    eoiTrend: Array<{ name: string; value: number }>;
    leadDistribution: Array<{ name: string; value: number }>;
    approvalRatio: Array<{ name: string; value: number }>;
  };
}

interface Project {
  id: string;
  name: string;
  eoiCount: number;
  closures: number;
  activeCPs: number;
}

interface CP {
  id: string;
  name: string;
  registeredLeads: number;
  submittedEOIs: number;
  approvedEOIs: number;
}

export default function AdminAnalyticsPage() {
  const router = useRouter();
  const { data: overviewData, isLoading: overviewLoading } = useAdminOverview();
  const { data: projectsData } = useAdminProjects();
  const { data: cpsData } = useAdminCPs();

  const overview = overviewData as OverviewData | undefined;
  const projects = (projectsData as Project[]) || [];
  const cps = (cpsData as CP[]) || [];

  if (overviewLoading) {
    return <div className="space-y-6"><LoadingSkeleton rows={6} /></div>;
  }

  if (!overview) {
    return (
      <div>
        <EmptyState title="Analytics unavailable" description="Could not load analytics data." />
      </div>
    );
  }

  const eoiByProject = projects.map((p) => ({
    name: p.name.length > 15 ? `${p.name.slice(0, 15)}…` : p.name,
    value: p.eoiCount,
  }));

  const closuresByProject = projects.map((p) => ({
    name: p.name.length > 15 ? `${p.name.slice(0, 15)}…` : p.name,
    value: p.closures,
  }));

  const cpPerformance = [...cps]
    .sort((a, b) => b.approvedEOIs - a.approvedEOIs)
    .slice(0, 8)
    .map((cp) => ({
      name: cp.name.length > 12 ? `${cp.name.slice(0, 12)}…` : cp.name,
      value: cp.approvedEOIs,
    }));

  const cpLeadVolume = [...cps]
    .sort((a, b) => b.registeredLeads - a.registeredLeads)
    .slice(0, 8)
    .map((cp) => ({
      name: cp.name.length > 12 ? `${cp.name.slice(0, 12)}…` : cp.name,
      value: cp.registeredLeads,
    }));

  const conversionFunnel = [
    { name: "Leads", value: overview.stats.totalLeads.value },
    { name: "EOIs", value: overview.stats.totalEOIs.value },
    { name: "Approved", value: overview.stats.approvedEOIs.value },
    { name: "Bookings", value: overview.stats.closures.value },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description="Advanced insights across projects, partners, and EOIs"
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard title="Channel Partners" value={overview.stats.totalCPs.value} icon={Users} growth={overview.stats.totalCPs.growth} onClick={() => router.push("/admin/channel-partners")} />
        <StatCard title="Total Leads" value={overview.stats.totalLeads.value} icon={UserCheck} growth={overview.stats.totalLeads.growth} onClick={() => router.push("/admin/leads")} />
        <StatCard title="Total EOIs" value={overview.stats.totalEOIs.value} icon={FileText} growth={overview.stats.totalEOIs.growth} onClick={() => router.push("/admin/eois")} />
        <StatCard title="Bookings" value={overview.stats.closures.value} icon={TrendingUp} growth={overview.stats.closures.growth} onClick={() => router.push("/admin/leads?journey=BOOKED")} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ChartCard title="EOI Submission Trend" type="line" data={overview.charts.eoiTrend} height={280} />
        <ChartCard title="Conversion Funnel" type="bar" data={conversionFunnel} height={280} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ChartCard title="Lead Distribution by Project" type="bar" data={overview.charts.leadDistribution} height={280} />
        <ChartCard title="Approval Ratio" type="pie" data={overview.charts.approvalRatio} height={280} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ChartCard title="EOIs by Project" type="bar" data={eoiByProject} height={280} />
        <ChartCard title="Approved EOIs by Project" type="bar" data={closuresByProject} height={280} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ChartCard title="Top CPs by Approved EOIs" type="bar" data={cpPerformance} height={280} />
        <ChartCard title="Top CPs by Lead Volume" type="bar" data={cpLeadVolume} height={280} />
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-foreground">Partner leaderboard</h2>
        <DataTable<CP>
          columns={[
            { key: "name", header: "Channel Partner" },
            { key: "registeredLeads", header: "Leads", render: (cp) => String(cp.registeredLeads ?? 0) },
            { key: "submittedEOIs", header: "EOIs", render: (cp) => String(cp.submittedEOIs ?? 0) },
            { key: "approvedEOIs", header: "Approved EOIs", render: (cp) => String(cp.approvedEOIs ?? 0) },
            {
              key: "conversion",
              header: "EOI approval rate",
              render: (cp) => {
                const submitted = cp.submittedEOIs ?? 0;
                return submitted > 0 ? `${Math.round(((cp.approvedEOIs ?? 0) / submitted) * 100)}%` : "—";
              },
            },
          ]}
          data={[...cps].sort((a, b) => (b.approvedEOIs ?? 0) - (a.approvedEOIs ?? 0) || (b.registeredLeads ?? 0) - (a.registeredLeads ?? 0)).slice(0, 10)}
          onRowClick={(cp) => router.push(`/admin/channel-partners?id=${encodeURIComponent(cp.id)}`)}
          emptyTitle="No channel partners yet"
        />
      </section>
    </div>
  );
}
