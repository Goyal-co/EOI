"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { DataTable, StatusBadge, Select, Button, PageHeader, Input } from "@goyal/ui";
import { EoiVerificationDrawer } from "@/components/admin/eoi-verification-drawer";
import { useAdminProjects, useAdminCPs } from "@/lib/hooks";
import { Download, Search } from "lucide-react";

async function fetcher<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Failed to fetch");
  return res.json();
}

interface EOIRecord {
  id: string;
  referenceNumber?: string;
  status: string;
  journeyStatus: string;
  customerName: string;
  customerEmail: string;
  project: string;
  cpName: string;
  teamMemberName?: string | null;
  chequeUploaded: boolean;
  chequeNumber?: string;
  submittedAt?: string;
}

export default function AdminEOIsPage() {
  const searchParams = useSearchParams();
  const [statusFilter, setStatusFilter] = useState(searchParams.get("status") || "");
  const [chequeFilter, setChequeFilter] = useState(searchParams.get("cheque") || "");
  const [cpFilter, setCpFilter] = useState(searchParams.get("cpId") || "");
  const [projectFilter, setProjectFilter] = useState(searchParams.get("projectId") || "");
  const [search, setSearch] = useState(searchParams.get("q") || "");
  const [reviewId, setReviewId] = useState<string | null>(searchParams.get("id"));

  const { data: projectsData } = useAdminProjects();
  const { data: cpsData } = useAdminCPs();

  useEffect(() => {
    setStatusFilter(searchParams.get("status") || "");
    setChequeFilter(searchParams.get("cheque") || "");
    setCpFilter(searchParams.get("cpId") || "");
    setProjectFilter(searchParams.get("projectId") || "");
    setSearch(searchParams.get("q") || "");
    const id = searchParams.get("id");
    if (id) setReviewId(id);
  }, [searchParams]);

  const queryParams = new URLSearchParams();
  if (statusFilter) queryParams.set("status", statusFilter);
  if (chequeFilter) queryParams.set("cheque", chequeFilter);
  if (cpFilter) queryParams.set("cpId", cpFilter);
  if (projectFilter) queryParams.set("projectId", projectFilter);
  if (search.trim()) queryParams.set("q", search.trim());

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin", "all-eois", statusFilter, chequeFilter, cpFilter, projectFilter, search.trim()],
    queryFn: () => fetcher<EOIRecord[]>(`/api/admin/eois?${queryParams.toString()}`),
    placeholderData: (previous) => previous,
  });

  const exportParams = new URLSearchParams(queryParams);
  exportParams.set("type", "eois");
  exportParams.set("format", "csv");

  const projects = (projectsData as { id: string; name: string }[]) || [];
  const cps = (cpsData as { id: string; name: string }[]) || [];
  const rows = data || [];

  const hasActiveFilters = !!(statusFilter || chequeFilter || cpFilter || projectFilter || search.trim());

  const chequeBadge = useMemo(
    () => (row: EOIRecord) => {
      if (row.chequeUploaded) return "CHEQUE_UPLOADED";
      if (row.status === "SUBMITTED" || row.status === "UNDER_REVIEW" || row.status === "CORRECTION_REQUESTED") {
        return "CHEQUE_MISSING";
      }
      return "CHEQUE_NOT_REQUIRED";
    },
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customer EOIs"
        description="All expression of interest submissions across projects and channel partners."
        breadcrumb={[
          { label: "Dashboard", href: "/admin" },
          { label: "Customer EOIs" },
        ]}
        actions={
          <Button variant="outline" size="sm" onClick={() => window.open(`/api/admin/export?${exportParams.toString()}`, "_blank")}>
            <Download className="h-4 w-4" /> {hasActiveFilters ? "Export filtered CSV" : "Export CSV"}
          </Button>
        }
      />

      {isError && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 text-red-800 px-4 py-3 text-sm">
          <span>EOIs could not be loaded.</span>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button>
        </div>
      )}

      <DataTable<EOIRecord>
        columns={[
          { key: "referenceNumber", header: "EOI Ref", render: (r) => r.referenceNumber || "—" },
          { key: "customerName", header: "Customer" },
          { key: "project", header: "Project" },
          { key: "cpName", header: "Channel Partner" },
          { key: "teamMemberName", header: "Team member", render: (row: EOIRecord) => row.teamMemberName || "—" },
          {
            key: "status",
            header: "EOI status",
            render: (r) => (
              <div className="flex flex-col items-start gap-1">
                <StatusBadge status={r.status} />
                {r.journeyStatus && r.journeyStatus !== r.status && (
                  <span className="text-xs text-muted-foreground">Journey: {r.journeyStatus === "ACTIVE" || r.journeyStatus === "DRAFT" ? "punched" : (r.journeyStatus || "").replace(/_/g, " ").toLowerCase()}</span>
                )}
              </div>
            ),
          },
          { key: "chequeUploaded", header: "Cheque", render: (r) => (
            <div>
              <StatusBadge status={chequeBadge(r)} />
              {r.chequeNumber && <span className="text-xs text-muted-foreground ml-1">#{r.chequeNumber}</span>}
            </div>
          )},
          { key: "submittedAt", header: "Submitted", render: (r) =>
            r.submittedAt ? new Date(r.submittedAt).toLocaleDateString("en-IN") : "—"
          },
        ]}
        data={rows}
        loading={isLoading && rows.length === 0}
        emptyTitle={hasActiveFilters ? "No matching EOIs" : "No EOIs yet"}
        onRowClick={(row) => setReviewId(row.id)}
        filterActions={
          hasActiveFilters ? (
            <Button variant="ghost" size="sm" onClick={() => {
              setStatusFilter("");
              setChequeFilter("");
              setCpFilter("");
              setProjectFilter("");
              setSearch("");
            }}>
              Clear filters
            </Button>
          ) : undefined
        }
        filters={
          <>
            <div className="relative w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search customer, mobile, ref, CP"
                className="pl-9"
                aria-label="Search EOIs"
              />
            </div>
            <Select
              label=""
              aria-label="Filter by project"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              options={[
                { value: "", label: "All Projects" },
                ...projects.map((p) => ({ value: p.id, label: p.name })),
              ]}
              className="w-44"
            />
            <Select
              label=""
              aria-label="Filter by channel partner"
              value={cpFilter}
              onChange={(e) => setCpFilter(e.target.value)}
              options={[
                { value: "", label: "All CPs" },
                ...cps.map((cp) => ({ value: cp.id, label: cp.name })),
              ]}
              className="w-44"
            />
            <Select
              label=""
              aria-label="Filter by EOI status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              options={[
                { value: "", label: "All Statuses" },
                { value: "PENDING_SUBMISSION", label: "Pending submission" },
                { value: "SUBMITTED", label: "Submitted" },
                { value: "UNDER_REVIEW", label: "Under Review" },
                { value: "CORRECTION_REQUESTED", label: "Correction Requested" },
                { value: "APPROVED", label: "Approved" },
                { value: "REJECTED", label: "Rejected" },
                { value: "DRAFT", label: "Draft" },
                { value: "CLOSED", label: "Closed" },
              ]}
              className="w-44"
            />
            <Select
              label=""
              aria-label="Filter by cheque"
              value={chequeFilter}
              onChange={(e) => setChequeFilter(e.target.value)}
              options={[
                { value: "", label: "All Cheques" },
                { value: "uploaded", label: "Cheque Uploaded" },
                { value: "missing", label: "Cheque Missing" },
              ]}
              className="w-44"
            />
          </>
        }
      />

      <EoiVerificationDrawer eoiId={reviewId} onClose={() => setReviewId(null)} />
    </div>
  );
}
