"use client";

import { useState, useMemo, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import {
  DataTable, StatusBadge, Button, Drawer, Card, Modal, useToast, Textarea, PageHeader, Input,
} from "@goyal/ui";
import { Eye, CheckCircle, Ban, ExternalLink, Download, FileText, Trash2, Search } from "lucide-react";
import { useAdminCPs, useAdminProjects } from "@/lib/hooks";
import { useAdminRole } from "@/lib/use-admin-role";
import {
  downloadPresignedAsset,
  openPresignedAsset,
  inlinePreviewUrl,
  resolvePreviewKind,
} from "@/lib/files/open-asset";
import { publicPortalPath } from "@/lib/portal-paths";

interface ChannelPartner {
  id: string;
  name: string;
  email: string;
  companyName: string;
  reraNumber: string;
  mobile: string;
  registeredLeads: number;
  submittedEOIs: number;
  approvedEOIs: number;
  closures: number;
  status: string;
  city: string;
  createdAt: string;
  blockReason?: string | null;
}

interface CPDocument {
  id: string;
  type: string;
  fileName: string;
  fileUrl: string;
  mimeType?: string | null;
}

interface CPProfile {
  id: string;
  companyName: string;
  reraNumber: string;
  panNumber?: string | null;
  gstNumber?: string | null;
  city: string;
  mobile?: string | null;
  status: string;
  blockReason?: string | null;
  user: { name: string; email: string; status: string };
  documents?: CPDocument[];
  projectAccess?: { projectId: string; project: { id: string; name: string } }[];
  performance: {
    totalLeads: number;
    totalEOIs: number;
    approvedEOIs: number;
    approvalRatio: number;
    projectWise: Record<string, number>;
  };
  teamMembers?: Array<{
    id: string;
    name: string;
    email: string | null;
    mobile?: string | null;
    role: string | null;
    status: string;
    performance: { totalLeads: number; booked: number; siteVisits: number };
  }>;
}

interface Project {
  id: string;
  name: string;
  status?: string;
}

type TabFilter = "all" | "pending" | "blocked";

const DOC_DISPLAY_ORDER = ["RERA_CERT", "PAN", "CHEQUE", "GST_CERT", "VISITING_CARD"];

function sortRegistrationDocs(docs: CPDocument[]): CPDocument[] {
  return [...docs].sort((a, b) => {
    const ai = DOC_DISPLAY_ORDER.indexOf(a.type);
    const bi = DOC_DISPLAY_ORDER.indexOf(b.type);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
}

function DocumentPreviewCard({
  doc,
  label,
}: {
  doc: CPDocument;
  label: string;
}) {
  const apiPath = `/api/admin/documents/${doc.id}/download`;
  const previewUrl = inlinePreviewUrl(apiPath);
  const kind = resolvePreviewKind({
    mimeType: doc.mimeType,
    fileName: doc.fileName,
    fileUrl: doc.fileUrl,
  });
  const [failed, setFailed] = useState(false);

  const handleImageError = () => {
    setFailed(true);
  };

  const kindBadge =
    kind === "image" ? "Image" : kind === "pdf" ? "PDF" : "File";

  return (
    <div className="rounded-lg border border-border overflow-hidden bg-background">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="text-sm font-medium text-foreground truncate">{label}</p>
            <span className="shrink-0 rounded-md border border-navy/15 bg-navy/5 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-navy">
              {kindBadge}
            </span>
          </div>
          <p className="text-xs text-muted-foreground truncate">{doc.fileName}</p>
        </div>
        <div className="flex gap-1 shrink-0">
          <Button variant="outline" size="sm" onClick={() => openPresignedAsset(apiPath)} title="Open document" aria-label={`Open ${doc.fileName}`}>
            <ExternalLink className="h-3.5 w-3.5" />
            View
          </Button>
          <Button variant="ghost" size="sm" onClick={() => downloadPresignedAsset(apiPath)}>
            <Download className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {failed ? (
        <div className="flex items-center gap-3 px-3 py-4 text-sm text-muted-foreground">
          <FileText className="h-8 w-8 shrink-0 opacity-60" />
          <div>
            <p>Preview unavailable — use View to open the file.</p>
            <p className="text-xs mt-0.5">Supports image (JPG/PNG/WebP) and PDF uploads.</p>
          </div>
        </div>
      ) : kind === "image" ? (
        <button
          type="button"
          onClick={() => openPresignedAsset(apiPath)}
          className="block w-full text-left bg-[#f3f4f6]"
        >
          <img
            src={previewUrl}
            alt={label}
            className="w-full max-h-80 object-contain"
            onError={handleImageError}
          />
        </button>
      ) : kind === "pdf" ? (
        <div className="bg-[#f3f4f6]">
          <iframe
            title={`${label} PDF preview`}
            src={`${previewUrl}#toolbar=0&navpanes=0`}
            className="w-full h-72 border-0 bg-white"
          />
          <p className="px-3 py-2 text-xs text-muted-foreground">
            PDF preview — use View if the embed does not load in your browser.
          </p>
        </div>
      ) : (
        <div className="flex items-center gap-3 px-3 py-4 text-sm text-muted-foreground">
          <FileText className="h-8 w-8 shrink-0 opacity-60" />
          <span>Attached file — open with View to review.</span>
        </div>
      )}
    </div>
  );
}

export default function AdminChannelPartnersPage() {
  const { canDelete } = useAdminRole();
  const searchParams = useSearchParams();
  const { data, isLoading } = useAdminCPs();
  const { data: projectsData } = useAdminProjects();
  const allCps = useMemo(() => (data as ChannelPartner[]) || [], [data]);
  const projects = (projectsData as Project[]) || [];
  const assignableProjects = projects.filter((project) => project.status !== "INACTIVE");
  const qc = useQueryClient();
  const { addToast } = useToast();

  const initialTab = searchParams.get("tab");
  const [tab, setTab] = useState<TabFilter>(
    initialTab === "pending" || initialTab === "blocked" ? initialTab : "all",
  );
  const [search, setSearch] = useState(searchParams.get("q") || "");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [profile, setProfile] = useState<CPProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  const [approveModalOpen, setApproveModalOpen] = useState(false);
  const [cpToApprove, setCpToApprove] = useState<ChannelPartner | null>(null);
  const [approveDocs, setApproveDocs] = useState<CPDocument[]>([]);
  const [loadingApproveDocs, setLoadingApproveDocs] = useState(false);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);

  const [blockModalOpen, setBlockModalOpen] = useState(false);
  const [cpToBlock, setCpToBlock] = useState<ChannelPartner | null>(null);
  const [blockReason, setBlockReason] = useState("");
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [cpToDelete, setCpToDelete] = useState<ChannelPartner | null>(null);

  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [cpToAssign, setCpToAssign] = useState<CPProfile | null>(null);

  const [selectedCpIds, setSelectedCpIds] = useState<string[]>([]);
  const [bulkAssignOpen, setBulkAssignOpen] = useState(false);
  const [bulkProjectIds, setBulkProjectIds] = useState<string[]>([]);
  const [bulkAssignLoading, setBulkAssignLoading] = useState(false);

  const pendingCount = useMemo(() => allCps.filter((cp) => cp.status === "PENDING").length, [allCps]);
  const blockedCount = useMemo(() => allCps.filter((cp) => cp.status === "BLOCKED").length, [allCps]);

  const cps = useMemo(() => {
    const byTab =
      tab === "pending"
        ? allCps.filter((cp) => cp.status === "PENDING")
        : tab === "blocked"
          ? allCps.filter((cp) => cp.status === "BLOCKED")
          : allCps;
    const q = search.trim().toLowerCase();
    if (!q) return byTab;
    const digits = q.replace(/\D/g, "");
    return byTab.filter((cp) => {
      const haystack = [
        cp.name,
        cp.email,
        cp.companyName,
        cp.reraNumber,
        cp.mobile,
        cp.city,
        cp.status,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (haystack.includes(q)) return true;
      if (digits.length >= 4) {
        const mobileDigits = String(cp.mobile || "").replace(/\D/g, "");
        if (mobileDigits.includes(digits)) return true;
      }
      return false;
    });
  }, [allCps, tab, search]);

  useEffect(() => {
    setSelectedCpIds((prev) => {
      const next = prev.filter((id) => allCps.some((cp) => cp.id === id));
      return next.length === prev.length ? prev : next;
    });
  }, [allCps]);

  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (tabParam === "pending" || tabParam === "blocked" || tabParam === "all") setTab(tabParam);
    const q = searchParams.get("q");
    if (q) setSearch(q);
  }, [searchParams]);

  const openedPartnerId = useRef<string | null>(null);
  useEffect(() => {
    const id = searchParams.get("id");
    if (!id || allCps.length === 0 || openedPartnerId.current === id) return;
    const match = allCps.find((cp) => cp.id === id);
    if (!match) return;
    openedPartnerId.current = id;
    void viewProfile(match);
    // Open a deep-linked partner once the list is available.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, allCps]);

  const exportParams = new URLSearchParams({ type: "cps", format: "csv" });
  if (tab === "pending") exportParams.set("status", "PENDING");
  if (tab === "blocked") exportParams.set("status", "BLOCKED");
  if (search.trim()) exportParams.set("q", search.trim());

  const selectedApprovedCount = useMemo(
    () => selectedCpIds.filter((id) => allCps.find((cp) => cp.id === id)?.status === "APPROVED").length,
    [selectedCpIds, allCps],
  );

  const openBulkAssign = () => {
    setBulkProjectIds([]);
    setBulkAssignOpen(true);
  };

  const toggleBulkProject = (projectId: string) => {
    setBulkProjectIds((prev) =>
      prev.includes(projectId) ? prev.filter((id) => id !== projectId) : [...prev, projectId],
    );
  };

  const handleBulkAssign = async () => {
    const approvedIds = selectedCpIds.filter(
      (id) => allCps.find((cp) => cp.id === id)?.status === "APPROVED",
    );
    if (approvedIds.length === 0) {
      addToast({ type: "error", title: "No approved partners selected" });
      return;
    }
    if (bulkProjectIds.length === 0) {
      addToast({ type: "error", title: "Select at least one project" });
      return;
    }
    setBulkAssignLoading(true);
    try {
      const res = await fetch("/api/admin/channel-partners/bulk-assign-projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cpIds: approvedIds, projectIds: bulkProjectIds }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Bulk assign failed");
      addToast({
        type: "success",
        title: "Projects assigned",
        message: `Added access for ${approvedIds.length} partner(s) to ${bulkProjectIds.length} project(s). Existing assignments kept.`,
      });
      setBulkAssignOpen(false);
      setSelectedCpIds([]);
      setBulkProjectIds([]);
      qc.invalidateQueries({ queryKey: ["admin", "cps"] });
    } catch (e) {
      addToast({ type: "error", title: "Bulk assign failed", message: (e as Error).message });
    } finally {
      setBulkAssignLoading(false);
    }
  };

  const viewProfile = async (cp: ChannelPartner) => {
    setDrawerOpen(true);
    setLoadingProfile(true);
    setProfile(null);
    try {
      const res = await fetch(`/api/admin/channel-partners/${cp.id}`);
      if (!res.ok) throw new Error("Failed to load profile");
      setProfile(await res.json());
    } catch (e) {
      addToast({ type: "error", title: "Failed to load profile", message: (e as Error).message });
      setDrawerOpen(false);
    } finally {
      setLoadingProfile(false);
    }
  };

  const openApproveModal = async (cp: ChannelPartner) => {
    setCpToApprove(cp);
    setSelectedProjectIds([]);
    setApproveDocs([]);
    setApproveModalOpen(true);
    setLoadingApproveDocs(true);
    try {
      const res = await fetch(`/api/admin/channel-partners/${cp.id}`);
      if (res.ok) {
        const data = await res.json();
        setApproveDocs(sortRegistrationDocs(data.documents || []));
        const existingAccess = Array.isArray(data.projectAccess)
          ? data.projectAccess.map((access: { projectId?: string }) => access.projectId).filter((id: string | undefined): id is string => Boolean(id))
          : [];
        if (existingAccess.length) setSelectedProjectIds(existingAccess);
      }
    } catch {
      // non-blocking — approve can continue without docs preview
    } finally {
      setLoadingApproveDocs(false);
    }
  };

  const docLabel = (type: string) => {
    const labels: Record<string, string> = {
      RERA_CERT: "RERA Certificate",
      PAN: "PAN Document",
      CHEQUE: "Cancelled Cheque",
      GST_CERT: "GST Certificate",
      VISITING_CARD: "Visiting Card",
    };
    return labels[type] || type.replace(/_/g, " ");
  };

  const DocumentsList = ({ docs, emptyText }: { docs: CPDocument[]; emptyText: string }) => {
    if (docs.length === 0) {
      return <p className="text-sm text-muted-foreground">{emptyText}</p>;
    }
    return (
      <div className="space-y-3 max-h-[28rem] overflow-y-auto pr-1">
        {sortRegistrationDocs(docs).map((doc) => (
          <DocumentPreviewCard key={doc.id} doc={doc} label={docLabel(doc.type)} />
        ))}
      </div>
    );
  };

  const toggleProject = (projectId: string) => {
    setSelectedProjectIds((prev) =>
      prev.includes(projectId) ? prev.filter((id) => id !== projectId) : [...prev, projectId]
    );
  };

  const allProjectIds = useMemo(() => projects.map((p) => p.id), [projects]);
  const allSelected = projects.length > 0 && selectedProjectIds.length === projects.length;

  const selectAllProjects = () => setSelectedProjectIds(allProjectIds);
  const clearAllProjects = () => setSelectedProjectIds([]);

  const projectSelectionHeader = (
    <div className="flex items-center justify-between gap-3 pb-2 border-b border-border">
      <label className="flex items-center gap-2 cursor-pointer text-sm font-medium">
        <input
          type="checkbox"
          checked={allSelected}
          onChange={() => (allSelected ? clearAllProjects() : selectAllProjects())}
          className="rounded"
        />
        {allSelected ? "Clear all" : "Select all"}
      </label>
      <span className="text-xs text-muted-foreground">
        {selectedProjectIds.length} of {projects.length} selected
      </span>
    </div>
  );

  const handleApprove = async () => {
    if (!cpToApprove) return;
    setActionLoading(cpToApprove.id);
    try {
      const res = await fetch(`/api/admin/channel-partners/${cpToApprove.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "APPROVED", projectIds: selectedProjectIds }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to approve partner");
      }
      await qc.invalidateQueries({ queryKey: ["admin", "cps"] });
      addToast({
        type: "success",
        title: "Partner approved",
        message: `${cpToApprove.name} has been approved.`,
      });
      setApproveModalOpen(false);
      setCpToApprove(null);
    } catch (e) {
      addToast({ type: "error", title: "Action failed", message: (e as Error).message });
    } finally {
      setActionLoading(null);
    }
  };

  const openAssignProjectsModal = (cpProfile: CPProfile) => {
    setCpToAssign(cpProfile);
    setSelectedProjectIds(cpProfile.projectAccess?.map((a) => a.projectId) ?? []);
    setAssignModalOpen(true);
  };

  const handleAssignProjects = async () => {
    if (!cpToAssign) return;
    setActionLoading(cpToAssign.id);
    try {
      const res = await fetch(`/api/admin/channel-partners/${cpToAssign.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectIds: selectedProjectIds }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to assign projects");
      }
      await qc.invalidateQueries({ queryKey: ["admin", "cps"] });
      const refreshed = await fetch(`/api/admin/channel-partners/${cpToAssign.id}`);
      if (refreshed.ok) setProfile(await refreshed.json());
      addToast({
        type: "success",
        title: "Projects updated",
        message: `Project access updated for ${cpToAssign.user.name}.`,
      });
      setAssignModalOpen(false);
      setCpToAssign(null);
    } catch (e) {
      addToast({ type: "error", title: "Action failed", message: (e as Error).message });
    } finally {
      setActionLoading(null);
    }
  };

  const openBlockModal = (cp: ChannelPartner) => {
    setCpToBlock(cp);
    setBlockReason("");
    setBlockModalOpen(true);
  };

  const handleBlock = async () => {
    if (!cpToBlock || !blockReason.trim()) return;
    setActionLoading(cpToBlock.id);
    try {
      const res = await fetch(`/api/admin/channel-partners/${cpToBlock.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "BLOCKED", blockReason: blockReason.trim() }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to block partner");
      }
      await qc.invalidateQueries({ queryKey: ["admin", "cps"] });
      addToast({
        type: "success",
        title: "Partner blocked",
        message: `${cpToBlock.name} has been blocked.`,
      });
      setBlockModalOpen(false);
      setCpToBlock(null);
    } catch (e) {
      addToast({ type: "error", title: "Action failed", message: (e as Error).message });
    } finally {
      setActionLoading(null);
    }
  };

  const updateStatus = async (cp: ChannelPartner, status: "BLOCKED") => {
    openBlockModal(cp);
  };

  const openDeleteModal = (cp: ChannelPartner) => {
    setCpToDelete(cp);
    setDeleteModalOpen(true);
  };

  const handleDelete = async () => {
    if (!cpToDelete) return;
    setActionLoading(cpToDelete.id);
    try {
      const res = await fetch(`/api/admin/channel-partners/${cpToDelete.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || "Failed to delete channel partner");
      }
      await qc.invalidateQueries({ queryKey: ["admin", "cps"] });
      if (profile?.id === cpToDelete.id) {
        setDrawerOpen(false);
        setProfile(null);
      }
      addToast({
        type: "success",
        title: "Channel partner deleted",
        message: `${cpToDelete.name} and related records were removed.`,
      });
      setDeleteModalOpen(false);
      setCpToDelete(null);
    } catch (e) {
      addToast({ type: "error", title: "Delete failed", message: (e as Error).message });
    } finally {
      setActionLoading(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Channel Partners"
        description="Review, approve, and manage channel partner accounts"
        breadcrumb={[
          { label: "Dashboard", href: publicPortalPath("/admin") },
          { label: "Channel Partners" },
          ...(profile ? [{ label: profile.user.name }] : []),
        ]}
        actions={
          <Button variant="outline" size="sm" onClick={() => window.open(`/api/admin/export?${exportParams.toString()}`, "_blank")}>
            <Download className="h-4 w-4" />
            {tab !== "all" || search.trim() ? "Export filtered CSV" : "Export CSV"}
          </Button>
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-2">
          <Button
            variant={tab === "all" ? "default" : "outline"}
            size="sm"
            onClick={() => setTab("all")}
          >
            All
          </Button>
          <Button
            variant={tab === "pending" ? "default" : "outline"}
            size="sm"
            onClick={() => setTab("pending")}
          >
            Pending{pendingCount ? ` (${pendingCount})` : ""}
          </Button>
          <Button
            variant={tab === "blocked" ? "default" : "outline"}
            size="sm"
            onClick={() => setTab("blocked")}
          >
            Blocked{blockedCount ? ` (${blockedCount})` : ""}
          </Button>
        </div>
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, company, mobile, email, RERA…"
            className="pl-9"
            aria-label="Search channel partners"
          />
        </div>
      </div>

      {selectedCpIds.length > 0 && (
        <div className="sticky top-2 z-20 flex flex-col gap-3 rounded-xl border border-navy/15 bg-white/95 p-3 shadow-sm backdrop-blur sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-foreground">
            <span className="font-semibold">{selectedCpIds.length}</span> selected
            {selectedApprovedCount < selectedCpIds.length && (
              <span className="text-muted-foreground">
                {" "}
                ({selectedApprovedCount} approved can receive projects)
              </span>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setSelectedCpIds([])}>
              Clear
            </Button>
            <Button
              variant="gold"
              size="sm"
              disabled={selectedApprovedCount === 0}
              onClick={openBulkAssign}
            >
              Assign project(s)
            </Button>
          </div>
        </div>
      )}

      <DataTable
        columns={[
          { key: "name", header: "Name" },
          { key: "companyName", header: "Company" },
          {
            key: "mobile",
            header: "Mobile",
            render: (row) => {
              const mobile = String((row as ChannelPartner).mobile || "").trim();
              const looksLikeEmail = mobile.includes("@");
              return looksLikeEmail || !mobile ? "—" : mobile;
            },
          },
          { key: "reraNumber", header: "RERA No." },
          { key: "city", header: "City" },
          { key: "registeredLeads", header: "Leads" },
          { key: "submittedEOIs", header: "EOIs" },
          { key: "status", header: "Status", render: (row) => <StatusBadge status={row.status as string} /> },
        ]}
        data={cps}
        loading={isLoading}
        selectable
        getRowId={(row) => (row as ChannelPartner).id}
        selectedIds={selectedCpIds}
        onSelectionChange={setSelectedCpIds}
        isRowSelectable={(row) => (row as ChannelPartner).status === "APPROVED"}
        emptyTitle={
          search.trim()
            ? "No matching partners"
            : tab === "pending"
              ? "No pending partners"
              : tab === "blocked"
                ? "No blocked partners"
                : "No channel partners"
        }
        emptyDescription={
          search.trim()
            ? "Try a different name, company, mobile, email, or RERA number."
            : "Channel partners will appear here once they register."
        }
        actions={(row) => {
          const cp = row as ChannelPartner;
          return (
            <div className="flex gap-2 justify-end">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => viewProfile(cp)}
                title="View partner"
                aria-label={`View ${cp.name}`}
              >
                <Eye className="h-4 w-4" />
              </Button>
              {cp.status !== "APPROVED" && (
                <Button
                  variant="ghost"
                  size="sm"
                  loading={actionLoading === cp.id}
                  onClick={() => openApproveModal(cp)}
                  title={cp.status === "BLOCKED" ? "Re-approve partner" : "Approve partner"}
                  aria-label={`${cp.status === "BLOCKED" ? "Re-approve" : "Approve"} ${cp.name}`}
                >
                  <CheckCircle className="h-4 w-4 text-emerald-600" />
                </Button>
              )}
              {cp.status !== "BLOCKED" && (
                <Button
                  variant="ghost"
                  size="sm"
                  loading={actionLoading === cp.id}
                  onClick={() => updateStatus(cp, "BLOCKED")}
                  title="Block partner"
                  aria-label={`Block ${cp.name}`}
                >
                  <Ban className="h-4 w-4 text-red-500" />
                </Button>
              )}
              {canDelete && (
                <Button
                  variant="ghost"
                  size="sm"
                  loading={actionLoading === cp.id}
                  onClick={() => openDeleteModal(cp)}
                  title="Delete partner"
                  aria-label={`Delete ${cp.name}`}
                >
                  <Trash2 className="h-4 w-4 text-red-600" />
                </Button>
              )}
            </div>
          );
        }}
      />

      <Modal
        open={bulkAssignOpen}
        onOpenChange={(open) => {
          setBulkAssignOpen(open);
          if (!open) setBulkProjectIds([]);
        }}
        title="Assign projects to partners"
        description={`Add project access for ${selectedApprovedCount} approved partner(s). Existing assignments are kept.`}
        size="lg"
      >
        <div className="space-y-4">
          {assignableProjects.length === 0 ? (
            <p className="text-sm text-muted-foreground">No projects available.</p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              <div className="flex items-center justify-between pb-1">
                <p className="text-sm font-medium text-foreground">Projects</p>
                <button
                  type="button"
                  className="text-xs font-medium text-navy hover:underline"
                  onClick={() =>
                    setBulkProjectIds(
                      bulkProjectIds.length === assignableProjects.length ? [] : assignableProjects.map((p) => p.id),
                    )
                  }
                >
                  {bulkProjectIds.length === assignableProjects.length ? "Clear all" : "Select all"}
                </button>
              </div>
              {assignableProjects.map((project) => (
                <label
                  key={project.id}
                  className="flex items-center gap-3 rounded-lg border border-border p-3 cursor-pointer hover:bg-blue-50"
                >
                  <input
                    type="checkbox"
                    checked={bulkProjectIds.includes(project.id)}
                    onChange={() => toggleBulkProject(project.id)}
                    className="rounded"
                  />
                  <span className="text-sm font-medium text-foreground">{project.name}</span>
                </label>
              ))}
            </div>
          )}
          <div className="flex gap-3 justify-end pt-2">
            <Button variant="outline" onClick={() => setBulkAssignOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="gold"
              loading={bulkAssignLoading}
              disabled={bulkProjectIds.length === 0 || selectedApprovedCount === 0}
              onClick={handleBulkAssign}
            >
              Add access
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={approveModalOpen}
        onOpenChange={(open) => {
          setApproveModalOpen(open);
          if (!open) setCpToApprove(null);
        }}
        title={cpToApprove?.status === "BLOCKED" ? "Re-approve Channel Partner" : "Approve Channel Partner"}
        description={cpToApprove ? `Review documents and assign projects for ${cpToApprove.name}` : undefined}
        size="xl"
      >
        <div className="space-y-4">
          <div>
            <h4 className="text-sm font-semibold text-foreground mb-2">Registration Documents</h4>
            {loadingApproveDocs ? (
              <p className="text-sm text-muted-foreground">Loading documents...</p>
            ) : (
              <DocumentsList docs={approveDocs} emptyText="No documents uploaded with this registration." />
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            Select the projects this partner can access. You can change assignments later.
          </p>
          {projects.length === 0 ? (
            <p className="text-sm text-muted-foreground">No active projects available.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {projectSelectionHeader}
              {projects.map((project) => (
                <label
                  key={project.id}
                  className="flex items-center gap-3 rounded-lg border border-border p-3 cursor-pointer hover:bg-blue-50"
                >
                  <input
                    type="checkbox"
                    checked={selectedProjectIds.includes(project.id)}
                    onChange={() => toggleProject(project.id)}
                    className="rounded"
                  />
                  <span className="text-sm font-medium text-foreground">{project.name}</span>
                </label>
              ))}
            </div>
          )}
          <div className="flex gap-3 justify-end pt-2">
            <Button variant="outline" onClick={() => setApproveModalOpen(false)}>Cancel</Button>
            <Button
              variant="gold"
              loading={actionLoading === cpToApprove?.id}
              onClick={handleApprove}
              disabled={selectedProjectIds.length === 0}
            >
              Approve Partner
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={blockModalOpen}
        onOpenChange={(open) => {
          setBlockModalOpen(open);
          if (!open) setCpToBlock(null);
        }}
        title="Block Channel Partner"
        description={cpToBlock ? `Block ${cpToBlock.name}? They will lose portal access.` : undefined}
        size="md"
      >
        <div className="space-y-4">
          <Textarea
            label="Block Reason"
            value={blockReason}
            onChange={(e) => setBlockReason(e.target.value)}
            rows={3}
            placeholder="Enter reason for blocking this partner..."
          />
          <div className="flex gap-3 justify-end pt-2">
            <Button variant="outline" onClick={() => setBlockModalOpen(false)}>Cancel</Button>
            <Button
              variant="destructive"
              loading={actionLoading === cpToBlock?.id}
              onClick={handleBlock}
              disabled={blockReason.trim().length < 3}
            >
              Block Partner
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={assignModalOpen}
        onOpenChange={(open) => {
          setAssignModalOpen(open);
          if (!open) setCpToAssign(null);
        }}
        title="Manage Project Access"
        description={cpToAssign ? `Assign projects to ${cpToAssign.user.name}` : undefined}
        size="md"
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Select the projects this partner can access. Unchecking a project removes their access.
          </p>
          {projects.length === 0 ? (
            <p className="text-sm text-muted-foreground">No active projects available.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {projectSelectionHeader}
              {projects.map((project) => (
                <label
                  key={project.id}
                  className="flex items-center gap-3 rounded-lg border border-border p-3 cursor-pointer hover:bg-blue-50"
                >
                  <input
                    type="checkbox"
                    checked={selectedProjectIds.includes(project.id)}
                    onChange={() => toggleProject(project.id)}
                    className="rounded"
                  />
                  <span className="text-sm font-medium text-foreground">{project.name}</span>
                </label>
              ))}
            </div>
          )}
          <div className="flex gap-3 justify-end pt-2">
            <Button variant="outline" onClick={() => setAssignModalOpen(false)}>Cancel</Button>
            <Button
              variant="gold"
              loading={actionLoading === cpToAssign?.id}
              onClick={handleAssignProjects}
              disabled={selectedProjectIds.length === 0}
            >
              Save Projects
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={deleteModalOpen}
        onOpenChange={(open) => {
          setDeleteModalOpen(open);
          if (!open) setCpToDelete(null);
        }}
        title="Delete Channel Partner"
        description={
          cpToDelete
            ? `Delete ${cpToDelete.name}? This removes the partner, linked leads, and linked EOIs.`
            : undefined
        }
        size="md"
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            This action cannot be undone.
          </p>
          <div className="flex gap-3 justify-end pt-2">
            <Button variant="outline" onClick={() => setDeleteModalOpen(false)}>Cancel</Button>
            <Button
              variant="destructive"
              loading={actionLoading === cpToDelete?.id}
              onClick={handleDelete}
            >
              Delete Partner
            </Button>
          </div>
        </div>
      </Modal>

      <Drawer
        open={drawerOpen}
        onClose={() => { setDrawerOpen(false); setProfile(null); }}
        title="Channel Partner Profile"
      >
        {loadingProfile ? (
          <p className="text-sm text-muted-foreground">Loading profile...</p>
        ) : profile ? (
          <div className="space-y-4">
            <Card className="p-4">
              <h3 className="font-semibold text-foreground">{profile.user.name}</h3>
              <p className="text-sm text-muted-foreground">{profile.user.email}</p>
              {profile.mobile ? (
                <p className="mt-1 text-sm font-medium text-foreground">{profile.mobile}</p>
              ) : null}
              <div className="mt-2"><StatusBadge status={profile.status} /></div>
              {profile.status === "BLOCKED" && profile.blockReason ? (
                <p className="mt-2 text-sm text-red-700">Blocked: {profile.blockReason}</p>
              ) : null}
            </Card>

            <div className="grid grid-cols-2 gap-3">
              <Link href={`/admin/leads?cpId=${encodeURIComponent(profile.id)}`} className="rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30">
                <Card className="p-3 text-center hover:border-blue-300">
                  <p className="text-2xl font-bold text-foreground">{profile.performance.totalLeads}</p>
                  <p className="text-xs text-muted-foreground">Total Leads</p>
                </Card>
              </Link>
              <Link href={`/admin/eois?cpId=${encodeURIComponent(profile.id)}`} className="rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30">
                <Card className="p-3 text-center hover:border-blue-300">
                  <p className="text-2xl font-bold text-foreground">{profile.performance.totalEOIs}</p>
                  <p className="text-xs text-muted-foreground">Total EOIs</p>
                </Card>
              </Link>
              <Link href={`/admin/eois?cpId=${encodeURIComponent(profile.id)}&status=APPROVED`} className="rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30">
                <Card className="p-3 text-center hover:border-blue-300">
                  <p className="text-2xl font-bold text-emerald-600">{profile.performance.approvedEOIs}</p>
                  <p className="text-xs text-muted-foreground">Approved</p>
                </Card>
              </Link>
              <Card className="p-3 text-center">
                <p className="text-2xl font-bold text-[#2563EB]">{profile.performance.approvalRatio}%</p>
                <p className="text-xs text-muted-foreground">Approval Rate</p>
              </Card>
            </div>

            <Card className="p-4">
              <h4 className="text-sm font-semibold text-foreground mb-2">Company Details</h4>
              <dl className="space-y-1 text-sm">
                <div className="flex justify-between"><dt className="text-muted-foreground">Company</dt><dd>{profile.companyName || "—"}</dd></div>
                <div className="flex justify-between"><dt className="text-muted-foreground">Mobile</dt><dd>{profile.mobile || "—"}</dd></div>
                <div className="flex justify-between"><dt className="text-muted-foreground">RERA</dt><dd>{profile.reraNumber}</dd></div>
                {profile.panNumber && (
                  <div className="flex justify-between"><dt className="text-muted-foreground">PAN</dt><dd>{profile.panNumber}</dd></div>
                )}
                {profile.gstNumber && (
                  <div className="flex justify-between"><dt className="text-muted-foreground">GST</dt><dd>{profile.gstNumber}</dd></div>
                )}
                {profile.city && (
                  <div className="flex justify-between"><dt className="text-muted-foreground">City</dt><dd>{profile.city}</dd></div>
                )}
              </dl>
            </Card>

            <Card className="p-4">
              <h4 className="text-sm font-semibold text-foreground mb-2">Uploaded Documents</h4>
              <DocumentsList
                docs={profile.documents || []}
                emptyText="No documents uploaded."
              />
            </Card>

            {Object.keys(profile.performance.projectWise).length > 0 && (
              <Card className="p-4">
                <h4 className="text-sm font-semibold text-foreground mb-2">EOIs by Project</h4>
                {Object.entries(profile.performance.projectWise).map(([project, count]) => (
                  <div key={project} className="flex justify-between text-sm py-1 border-b border-border/60 last:border-0">
                    <span className="text-muted-foreground">{project}</span>
                    <span className="font-medium">{count}</span>
                  </div>
                ))}
              </Card>
            )}

            {(profile.teamMembers?.length ?? 0) > 0 && (
              <Card className="p-4">
                <h4 className="text-sm font-semibold text-foreground mb-2">Team members</h4>
                <div className="space-y-2">
                  {profile.teamMembers!.map((member) => (
                    <div key={member.id} className="flex flex-wrap justify-between gap-2 text-sm border-b border-border/60 pb-2 last:border-0">
                      <div>
                        <div className="font-medium">{member.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {member.role || "Member"}
                          {member.mobile ? ` · ${member.mobile}` : ""}
                          {member.email ? ` · ${member.email}` : ""}
                        </div>
                      </div>
                      <div className="text-xs text-muted-foreground text-right">
                        {member.performance.totalLeads} leads · {member.performance.siteVisits} SV · {member.performance.booked} booked
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {profile.status === "BLOCKED" && (
              <Button variant="gold" className="w-full" onClick={() => {
                const match = allCps.find((cp) => cp.id === profile.id);
                if (match) void openApproveModal(match);
              }}>
                Re-approve partner
              </Button>
            )}

            <Card className="p-4">
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-sm font-semibold text-foreground">Assigned Projects</h4>
                {profile.status === "APPROVED" && (
                  <Button variant="outline" size="sm" onClick={() => openAssignProjectsModal(profile)}>
                    Manage Projects
                  </Button>
                )}
              </div>
              {(profile.projectAccess?.length ?? 0) === 0 ? (
                <p className="text-sm text-muted-foreground">No projects assigned yet.</p>
              ) : (
                <ul className="space-y-1">
                  {profile.projectAccess!.map((access) => (
                    <li key={access.projectId} className="text-sm text-foreground">
                      {access.project.name}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
