"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Download } from "lucide-react";
import { Button, DataTable, Input, LoadingSkeleton, Select, PageHeader } from "@goyal/ui";

interface AuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  actorName: string;
  ipAddress?: string;
  metadata?: unknown;
  createdAt: string;
}

interface AuditResponse {
  logs: AuditEntry[];
  total: number;
  actions?: string[];
}

const PAGE_SIZE = 50;

async function fetcher<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Failed to fetch");
  return res.json();
}

function entityHref(row: AuditEntry): string | null {
  const id = encodeURIComponent(row.entityId);
  switch (row.entityType) {
    case "EOI":
      return `/admin/eois?id=${id}`;
    case "ChannelPartner":
      return `/admin/channel-partners?id=${id}`;
    case "Project":
      return row.action === "PROJECT_DELETED" ? null : `/admin/projects?id=${id}`;
    case "LeadIdentity":
      return row.action.includes("DELETE") ? null : `/admin/leads?id=${id}`;
    case "Lead":
      return `/admin/leads?q=${id}`;
    case "SupportTicket":
      return `/admin/support?id=${id}`;
    case "EoiAnnouncement":
      return `/admin/communications?q=${id}`;
    case "User":
      return "/admin/settings";
    case "PartnerPromotion":
      return "/admin/promotions";
    case "PortalGuideVideo":
      return "/admin/portal-guide";
    case "SystemSettings":
    case "EmailTemplate":
      return "/admin/settings";
    default:
      return null;
  }
}

function metadataPreview(metadata: unknown): string {
  if (!metadata) return "—";
  try {
    const text = typeof metadata === "string" ? metadata : JSON.stringify(metadata);
    return text.length > 80 ? `${text.slice(0, 80)}…` : text;
  } catch {
    return "—";
  }
}

export default function AdminAuditPage() {
  const [offset, setOffset] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [action, setAction] = useState("");

  const params = useMemo(() => {
    const search = new URLSearchParams({
      limit: String(PAGE_SIZE),
      offset: String(offset),
    });
    if (query.trim()) search.set("q", query.trim());
    if (action) search.set("action", action);
    return search.toString();
  }, [action, offset, query]);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin", "audit", params],
    queryFn: () => fetcher<AuditResponse>(`/api/admin/audit?${params}`),
    placeholderData: (previous) => previous,
  });

  const total = data?.total ?? 0;
  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + PAGE_SIZE, total);
  const expanded = data?.logs.find((row) => row.id === expandedId);
  const actionOptions = [
    { value: "", label: "All actions" },
    ...(data?.actions || []).map((value) => ({ value, label: value.replace(/_/g, " ") })),
  ];

  if (isLoading && !data) return <div className="space-y-6"><LoadingSkeleton rows={8} /></div>;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit Log"
        description={`System activity trail — ${total} ${total === 1 ? "entry" : "entries"}`}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const exportParams = new URLSearchParams({ type: "audit", format: "csv" });
              if (query.trim()) exportParams.set("q", query.trim());
              if (action) exportParams.set("action", action);
              window.open(`/api/admin/export?${exportParams.toString()}`, "_blank");
            }}
          >
            <Download className="h-4 w-4" /> Export CSV
          </Button>
        }
      />

      {isError && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <span>The audit log could not be loaded.</span>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button>
        </div>
      )}

      <DataTable<AuditEntry>
        columns={[
          {
            key: "createdAt",
            header: "Time",
            render: (r) => new Date(r.createdAt).toLocaleString("en-IN", {
              day: "numeric",
              month: "short",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            }),
          },
          { key: "action", header: "Action", render: (r) => r.action.replace(/_/g, " ") },
          { key: "entityType", header: "Entity" },
          { key: "entityId", header: "Entity ID", render: (r) => {
            const href = entityHref(r);
            const label = `${r.entityId.slice(0, 12)}${r.entityId.length > 12 ? "…" : ""}`;
            return href ? (
              <Link href={href} className="font-mono text-xs text-blue-600 hover:underline" title={r.entityId}>
                {label}
              </Link>
            ) : (
              <span className="font-mono text-xs" title={r.entityId}>{label}</span>
            );
          }},
          { key: "actorName", header: "Actor" },
          { key: "ipAddress", header: "IP", render: (r) => r.ipAddress || "—" },
          { key: "metadata", header: "Details", render: (r) => (
            <button
              type="button"
              className="max-w-[16rem] truncate text-left text-xs text-navy hover:underline"
              onClick={() => setExpandedId((id) => (id === r.id ? null : r.id))}
            >
              {metadataPreview(r.metadata)}
            </button>
          )},
        ]}
        data={data?.logs || []}
        loading={isLoading && !data}
        emptyTitle="No audit entries yet"
        emptyDescription={query || action ? "Try a different action or search term." : undefined}
        filters={
          <>
            <Input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOffset(0);
              }}
              placeholder="Search action, actor, entity"
              aria-label="Search audit log"
              className="min-w-[220px]"
            />
            <Select
              label="Action"
              value={action}
              onChange={(e) => {
                setAction(e.target.value);
                setOffset(0);
              }}
              options={actionOptions}
              className="min-w-[180px]"
            />
          </>
        }
      />

      {expanded && (
        <pre className="overflow-x-auto rounded-lg border border-border bg-white p-4 text-xs text-foreground">
          {JSON.stringify(expanded.metadata ?? {}, null, 2)}
        </pre>
      )}

      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {total === 0 ? "No entries" : `Showing ${pageStart}–${pageEnd} of ${total}`}
        </p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={offset === 0} onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))}>
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={offset + PAGE_SIZE >= total}
            onClick={() => setOffset((value) => value + PAGE_SIZE)}
          >
            Next
          </Button>
        </div>
      </div>
    </div>
  );
}
