"use client";

import { useState, useMemo, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  DataTable, Drawer, StatusBadge, Select, Button, Input, formatDate, useToast, PageHeader, LoadingSkeleton,
} from "@goyal/ui";
import { Clock, Copy, Layers3, Lock, Mail, MapPin, Pencil, Phone, Send } from "lucide-react";
import { usePartnerFosNames, usePartnerLeads, usePartnerProjects } from "@/lib/hooks";
import { useSession } from "next-auth/react";

function siteVisitInputDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const utcHour = date.getUTCHours();
  const anchor = utcHour === 12 ? date : new Date(date.getTime() + (utcHour >= 12 ? 12 : 0) * 60 * 60 * 1000);
  return anchor.toISOString().slice(0, 10);
}
import { partnerVisibleJourneyStatus } from "@/lib/partner-visible-status";
import { SubmitEOIModal } from "@/components/submit-eoi-modal";
import { PunchLeadModal } from "@/components/punch-lead-modal";
import { isValidMobile, normalizeMobile } from "@/lib/leads/phone";
import {
  emailFieldError,
  parsePartnerApiResponse,
  partnerApiFailureMessage,
  partnerCatchMessage,
  partnerConfirmationEmailFailure,
} from "@/lib/leads/submit-error";

interface AvailableProject {
  id: string;
  name: string;
  location: string;
  eoiStatus: string;
  eoiFormFiller?: "CUSTOMER" | "CP" | null;
  action: "EOI" | "LEAD_ONLY";
}

interface MappedProject {
  id: string;
  name: string;
  eoiStatus: string;
  action: "EOI" | "LEAD_ONLY";
}

type LockStatus = "ACTIVE" | "EXPIRED" | "COOLDOWN" | "NONE";

interface Lead {
  id: string;
  leadId?: string | null;
  customerName: string;
  customerEmail: string;
  customerMobile: string;
  configuration?: string;
  budget?: string;
  city?: string;
  notes?: string;
  leadStatus: string;
  journeyStatus?: string;
  intentType?: string;
  confirmationStatus?: string | null;
  siteVisitStatus?: string;
  siteVisitDate?: string | null;
  fosName?: string | null;
  teamMember?: { id: string; name: string } | null;
  createdAt: string;
  lockStatus?: LockStatus;
  isActiveLockHolder?: boolean;
  lockExpiresAt?: string | null;
  lockDaysRemaining?: number;
  cooldownExpiresAt?: string | null;
  cooldownDaysRemaining?: number;
  canActivate?: boolean;
  availableProjects?: AvailableProject[];
  mappedProjects?: MappedProject[];
  project: { id?: string; name: string };
  eoi?: { status: string; referenceNumber?: string; chequeUploaded?: boolean };
}

interface Project {
  id: string;
  name: string;
}

function maskMobile(mobile: string) {
  const digits = String(mobile || "").replace(/\D/g, "");
  if (digits.length < 2) return "••••••••";
  return `••••••••${digits.slice(-2)}`;
}

function maskEmail(email: string) {
  const value = String(email || "").trim();
  if (!value) return "No email";
  const at = value.indexOf("@");
  if (at <= 0) return "••••@••••.com";
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  const localMasked = `${local[0] ?? "•"}•••`;
  const domainParts = domain.split(".");
  const tld = domainParts.length > 1 ? domainParts[domainParts.length - 1] : "com";
  return `${localMasked}@••••.${tld}`;
}

function MaskedPii({ value, className }: { value: string; className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] tracking-wide text-muted-foreground ${className || ""}`}
      title="Contact details are masked for privacy"
    >
      <Lock className="h-3 w-3 shrink-0 opacity-70" aria-hidden />
      <span>{value}</span>
    </span>
  );
}

function PartnerLeadsContent() {
  const searchParams = useSearchParams();
  const [projectFilter, setProjectFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState(searchParams.get("status") || "");
  const [intentFilter, setIntentFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState(searchParams.get("search") || searchParams.get("q") || "");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [teamFilter, setTeamFilter] = useState("");
  const [leadPage, setLeadPage] = useState(1);
  const { data: session } = useSession();
  const [siteVisitDate, setSiteVisitDate] = useState("");
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [crossProject, setCrossProject] = useState<AvailableProject | null>(null);
  const [mapProjectId, setMapProjectId] = useState("");
  const [now, setNow] = useState(Date.now());
  const [sendingConfirmation, setSendingConfirmation] = useState(false);
  const [canExport, setCanExport] = useState(false);
  const [confirmationFlowEnabled, setConfirmationFlowEnabled] = useState<boolean | null>(null);
  const [activating, setActivating] = useState(false);
  const [editingContact, setEditingContact] = useState(false);
  const [editEmail, setEditEmail] = useState("");
  const [editMobile, setEditMobile] = useState("");
  const [savingContact, setSavingContact] = useState(false);
  const { addToast } = useToast();
  const qc = useQueryClient();

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    const status = searchParams.get("status");
    const linkedSearch = searchParams.get("search") || searchParams.get("q");
    if (linkedSearch) setSearchQuery(linkedSearch);
    if (!status) return;
    setStatusFilter(status === "DRAFT" || status === "PUNCHED" ? "ACTIVE" : status);
  }, [searchParams]);

  useEffect(() => {
    fetch("/api/partner/settings")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("settings"))))
      .then((data) => {
        setCanExport(!!data.permissions?.cpCanExportLeads);
        setConfirmationFlowEnabled(data.permissions?.cpConfirmationFlowEnabled !== false);
      })
      .catch(() => {
        setConfirmationFlowEnabled(true);
        addToast({
          type: "warning",
          title: "Could not load confirmation settings",
          message: "Send Confirmation stays available. Refresh the page if the button is missing.",
        });
      });
  }, [addToast]);

  // Live countdown only when this CP holds an active lock
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setMapProjectId("");
    setEditingContact(false);
    setEditEmail(selectedLead?.customerEmail || "");
    setEditMobile(selectedLead?.customerMobile || "");
  }, [selectedLead?.id, selectedLead?.customerEmail, selectedLead?.customerMobile]);

  const lockCountdown = (expiresAt?: string | null) => {
    if (!expiresAt) return "—";
    const remaining = Math.max(0, new Date(expiresAt).getTime() - now);
    if (remaining === 0) return "Expired";
    const days = Math.floor(remaining / 86_400_000);
    const hours = Math.floor((remaining % 86_400_000) / 3_600_000);
    const mins = Math.floor((remaining % 3_600_000) / 60_000);
    const secs = Math.floor((remaining % 60_000) / 1_000);
    const time = `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    return days > 0 ? `${days}d ${time}` : time;
  };

  const renderLockCell = (row: Lead) => {
    if (row.lockStatus === "ACTIVE" && row.isActiveLockHolder && row.lockExpiresAt) {
      return (
        <span className="font-mono text-xs font-medium text-amber-700">
          {lockCountdown(row.lockExpiresAt)}
        </span>
      );
    }
    if (row.lockStatus === "COOLDOWN") {
      return (
        <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
          Cooldown{row.cooldownDaysRemaining ? ` · ${row.cooldownDaysRemaining}d` : ""}
        </span>
      );
    }
    if (row.lockStatus === "EXPIRED") {
      return (
        <span className="inline-flex rounded-md bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700">
          Expired
        </span>
      );
    }
    return <span className="text-xs text-muted-foreground">—</span>;
  };

  const openLead = (lead: Lead) => {
    setSelectedLead(lead);
    setSiteVisitDate(
      lead.siteVisitDate ? siteVisitInputDate(lead.siteVisitDate) : "",
    );
  };

  const handleActivate = async (lead: Lead) => {
    setActivating(true);
    try {
      const res = await fetch("/api/partner/leads/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ leadId: lead.id }),
      });
      const data = await parsePartnerApiResponse(res);
      if (!res.ok) {
        addToast({
          type: "error",
          title: "Cannot activate",
          message: partnerApiFailureMessage(res, data, "activate this lead"),
        });
        return;
      }
      const projects = (data.availableProjects as AvailableProject[]) || [];
      const updated: Lead = {
        ...lead,
        canActivate: true,
        availableProjects: projects,
        mappedProjects: (data.mappedProjects as MappedProject[]) || lead.mappedProjects,
        customerMobile: typeof data.customerMobile === "string" ? data.customerMobile : lead.customerMobile,
        customerEmail: typeof data.customerEmail === "string" ? data.customerEmail : lead.customerEmail,
      };
      setSelectedLead(updated);
      const sameProject = projects.find((project) => project.id === lead.project?.id) || projects[0];
      setMapProjectId(sameProject?.id || "");
      if (sameProject && (projects.length === 1 || sameProject.id === lead.project?.id)) {
        setCrossProject(sameProject);
      }
      addToast({
        type: "success",
        title: "Ready to activate",
        message: projects.length
          ? "Select a project below to punch this lead again."
          : "This customer is already mapped to all your projects.",
      });
      await qc.invalidateQueries({ queryKey: ["partner", "leads"] });
    } catch (err) {
      addToast({ type: "error", title: "Activate failed", message: partnerCatchMessage(err, "activate this lead") });
    } finally {
      setActivating(false);
    }
  };

  useEffect(() => {
    setLeadPage(1);
  }, [projectFilter, statusFilter, intentFilter, debouncedSearch, fromDate, toDate, teamFilter]);

  const filters = useMemo(() => {
    const f: Record<string, string> = {};
    if (projectFilter) f.projectId = projectFilter;
    if (statusFilter) f.status = statusFilter;
    if (intentFilter) f.intentType = intentFilter;
    if (debouncedSearch) f.search = debouncedSearch;
    if (fromDate) f.fromDate = fromDate;
    if (toDate) f.toDate = toDate;
    if (teamFilter) f.team = teamFilter;
    f.page = String(leadPage);
    f.pageSize = "40";
    return f;
  }, [projectFilter, statusFilter, intentFilter, debouncedSearch, fromDate, toDate, teamFilter, leadPage]);

  const { data, isLoading, error: leadsError, isError: leadsFailed } = usePartnerLeads(filters);
  const { data: fosNames } = usePartnerFosNames();
  const { data: projects } = usePartnerProjects({ slim: true });
  const leads = (data?.items || []) as unknown as Lead[];
  const leadTotal = data?.total ?? leads.length;
  const leadPageSize = data?.pageSize || 40;
  const leadPageCount = Math.max(1, Math.ceil(leadTotal / leadPageSize));
  const projectList = (projects as Project[] | undefined) || [];

  const copyEmail = (email: string) => {
    navigator.clipboard.writeText(email);
    addToast({ type: "info", title: "Copied", message: "Email copied to clipboard" });
  };

  const contactLocked = (lead: Lead) =>
    lead.leadStatus === "BOOKED"
    || ["BOOKED", "SUBMITTED", "APPROVED", "CORRECTION_PENDING", "REJECTED"].includes(lead.journeyStatus || "");

  const handleSaveContact = async () => {
    if (!selectedLead) return;
    setSavingContact(true);
    try {
      const payload: { email?: string; mobile?: string } = {};
      if (editEmail.trim() !== selectedLead.customerEmail) payload.email = editEmail.trim();
      if (editMobile.trim() !== selectedLead.customerMobile) payload.mobile = editMobile.trim();
      if (payload.email === undefined && payload.mobile === undefined) {
        setEditingContact(false);
        return;
      }
      if (payload.email !== undefined) {
        const emailError = emailFieldError(payload.email);
        if (emailError) throw new Error(emailError);
      }
      if (payload.mobile !== undefined) {
        const mobile = normalizeMobile(payload.mobile);
        if (!isValidMobile(mobile)) {
          throw new Error("Enter a valid mobile number. India: 10 digits starting with 6–9. Other countries: include + and country code, for example +14155552671.");
        }
        payload.mobile = mobile;
      }
      const res = await fetch(`/api/partner/leads/${selectedLead.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await parsePartnerApiResponse(res);
      if (!res.ok) throw new Error(partnerApiFailureMessage(res, data, "update contact details"));
      const updated = {
        ...selectedLead,
        customerEmail: typeof data.customerEmail === "string" ? data.customerEmail : editEmail.trim(),
        customerMobile: typeof data.customerMobile === "string" ? data.customerMobile : editMobile.trim(),
        journeyStatus: typeof data.journeyStatus === "string" ? data.journeyStatus : selectedLead.journeyStatus,
        confirmationStatus: data.confirmationStatus === null || typeof data.confirmationStatus === "string"
          ? data.confirmationStatus
          : selectedLead.confirmationStatus,
      };
      setSelectedLead(updated);
      setEditingContact(false);
      addToast({
        type: "success",
        title: "Contact updated",
        message: data.confirmationQueued === true && payload.email
          ? "Customer contact saved. A confirmation email is being sent to the new address."
          : "Customer email and mobile have been saved.",
      });
      await qc.invalidateQueries({ queryKey: ["partner", "leads"] });
    } catch (e) {
      addToast({
        type: "error",
        title: "Update failed",
        message: partnerCatchMessage(e, "update contact details"),
      });
    } finally {
      setSavingContact(false);
    }
  };

  const canSendConfirmation = (lead: Lead) =>
    confirmationFlowEnabled === true &&
    Boolean(lead.customerEmail?.trim()) &&
    ["ACTIVE", "DRAFT", "CONFIRMATION_PENDING"].includes(lead.journeyStatus || "") &&
    (!lead.confirmationStatus || lead.confirmationStatus === "PENDING");

  const showActivate = (lead: Lead) => Boolean(lead.canActivate);

  const handleSendConfirmation = async (leadId: string) => {
    setSendingConfirmation(true);
    try {
      const res = await fetch(`/api/partner/leads/${leadId}/send-confirmation`, {
        method: "POST",
        credentials: "include",
      });
      const data = await parsePartnerApiResponse(res);
      if (!res.ok) throw new Error(partnerApiFailureMessage(res, data, "send confirmation"));
      if (data.success === false) {
        addToast({
          type: "warning",
          title: "Confirmation email not sent",
          message: partnerConfirmationEmailFailure(data.emailError, data.emailMocked),
        });
        await qc.invalidateQueries({ queryKey: ["partner", "leads"] });
        return;
      }
      addToast({ type: "success", title: "Confirmation sent", message: "Customer will receive an email to accept the association." });
      await qc.invalidateQueries({ queryKey: ["partner", "leads"] });
      setSelectedLead(null);
    } catch (e) {
      addToast({ type: "error", title: "Could not send confirmation", message: partnerCatchMessage(e, "send confirmation") });
    } finally {
      setSendingConfirmation(false);
    }
  };

  const filterBar = (
          <div className="flex flex-col gap-3 w-full">
            <Input
              placeholder="Search by name, email, or mobile..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="max-w-md"
            />
            <div className="flex flex-wrap gap-3">
            <Select
              label=""
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              options={[
                { value: "", label: "All Projects" },
                ...projectList.map((p) => ({ value: p.id, label: p.name })),
              ]}
          className="w-full sm:w-48"
            />
            <Select
              label=""
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              options={[
                { value: "", label: "All Statuses" },
                { value: "ACTIVE", label: "Punched" },
                { value: "CONFIRMATION_PENDING", label: "Confirmation Pending" },
                { value: "SUBMITTED", label: "Submitted" },
                { value: "APPROVED", label: "Approved" },
                { value: "BOOKED", label: "Booked" },
                { value: "REJECTED", label: "Rejected" },
                { value: "CORRECTION_PENDING", label: "Correction Pending" },
                { value: "LEAD_CONFIRMED", label: "Lead Confirmed" },
              ]}
          className="w-full sm:w-48"
            />
            <Select
              label=""
              value={intentFilter}
              onChange={(e) => setIntentFilter(e.target.value)}
              options={[
                { value: "", label: "All Types" },
                { value: "EOI", label: "EOI" },
            { value: "LEAD_ONLY", label: "Lead" },
          ]}
          className="w-full sm:w-40"
        />
        <Select
          label=""
          value={teamFilter}
          onChange={(e) => setTeamFilter(e.target.value)}
          options={[
            { value: "", label: "All team members" },
            ...Array.from(
              new Set(
                [
                  ...(fosNames || []),
                  ...leads.map((l) => l.teamMember?.name || l.fosName?.trim()),
                ].filter((n): n is string => !!n),
              ),
            )
              .sort()
              .map((name) => ({ value: name, label: name })),
          ]}
          className="w-full sm:w-48"
            />
            <Input
              type="date"
              label=""
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
          className="w-full sm:w-40"
            />
            <Input
              type="date"
              label=""
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
          className="w-full sm:w-40"
            />
        {(projectFilter || statusFilter || intentFilter || teamFilter || debouncedSearch || fromDate || toDate) && (
              <Button variant="ghost" size="sm" onClick={() => {
                setProjectFilter("");
                setStatusFilter("");
                setIntentFilter("");
            setTeamFilter("");
                setSearchQuery("");
                setFromDate("");
                setToDate("");
              }}>
                Clear filters
              </Button>
            )}
            </div>
          </div>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Leads"
        description="Track and manage your registered leads"
        actions={
          canExport && session?.user?.role === "CHANNEL_PARTNER" ? (
            <Button variant="outline" size="sm" onClick={() => {
              const params = new URLSearchParams(filters);
              params.delete("page");
              params.delete("pageSize");
              const query = params.toString();
              window.open(query ? `/api/partner/leads/export?${query}` : "/api/partner/leads/export", "_blank");
            }}>
              Export CSV
            </Button>
          ) : undefined
        }
      />

      {/* Mobile / tablet card list */}
      <div className="lg:hidden space-y-3">
        <div className="rounded-xl border border-border bg-card p-3 sm:p-4">{filterBar}</div>
        {isLoading ? (
          <LoadingSkeleton rows={5} />
        ) : leadsFailed ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-8 text-center">
            <p className="font-medium text-rose-900">Could not load leads</p>
            <p className="mt-1 text-sm text-rose-800">
              {leadsError instanceof Error ? leadsError.message : "Refresh the page and try again. If it keeps failing, sign in again."}
            </p>
          </div>
        ) : leads.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-8 text-center">
            <p className="font-medium text-foreground">No leads yet</p>
            <p className="mt-1 text-sm text-muted-foreground">Submit an EOI to register your first lead</p>
          </div>
        ) : (
          leads.map((lead) => (
            <div
              key={lead.id}
              className="rounded-xl border border-border bg-card p-4 shadow-sm"
            >
              <button
                type="button"
                onClick={() => openLead(lead)}
                className="w-full text-left active:opacity-90"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-foreground truncate">{lead.customerName}</p>
                    <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">{lead.leadId || "—"}</p>
                  </div>
                  {(() => {
                    const status = partnerVisibleJourneyStatus(lead.journeyStatus || lead.leadStatus);
                    return status ? <StatusBadge status={status} /> : null;
                  })()}
                </div>
                <p className="mt-2 text-sm text-muted-foreground truncate">{lead.project.name}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <MaskedPii value={maskMobile(lead.customerMobile)} />
                  <MaskedPii value={maskEmail(lead.customerEmail)} />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <StatusBadge status={lead.intentType === "LEAD_ONLY" ? "LEAD_ONLY" : "EOI"} />
                  {renderLockCell(lead)}
                </div>
              </button>
              {showActivate(lead) && (
                <div className="mt-3 border-t border-border pt-3">
                  <Button
                    variant="gold"
                    size="sm"
                    className="w-full min-h-10"
                    loading={activating && selectedLead?.id === lead.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleActivate(lead);
                    }}
                  >
                    Activate lead
                  </Button>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Desktop / large tablet table */}
      <div className="hidden lg:block">
      {leadsFailed ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-8 text-center">
          <p className="font-medium text-rose-900">Could not load leads</p>
          <p className="mt-1 text-sm text-rose-800">
            {leadsError instanceof Error ? leadsError.message : "Refresh the page and try again. If it keeps failing, sign in again."}
          </p>
        </div>
      ) : (
      <DataTable<Lead>
        columns={[
          { key: "leadId", header: "Lead ID", render: (row) => (
            <span className="font-mono text-xs font-medium text-foreground">{row.leadId || "—"}</span>
          )},
          { key: "customerName", header: "Customer", render: (row) => (
            <div>
              <p className="font-medium">{row.customerName}</p>
              <MaskedPii value={maskEmail(row.customerEmail)} />
            </div>
          )},
          { key: "project", header: "Project", render: (row) => row.project.name },
          { key: "teamMember", header: "Team member", render: (row) => row.teamMember?.name || row.fosName || "—" },
          { key: "intentType", header: "Type", render: (row) => (
            <StatusBadge status={row.intentType === "LEAD_ONLY" ? "LEAD_ONLY" : "EOI"} />
          )},
          { key: "customerMobile", header: "Mobile", render: (row) => (
            <MaskedPii value={maskMobile(row.customerMobile)} />
          )},
          { key: "leadStatus", header: "Status", render: (row) => {
            const status = partnerVisibleJourneyStatus(row.journeyStatus || row.leadStatus);
            return status ? <StatusBadge status={status} /> : <span className="text-muted-foreground">—</span>;
          }},
          { key: "eoi", header: "EOI Status", render: (row) => (
            row.intentType === "LEAD_ONLY"
              ? <span className="text-muted-foreground">N/A</span>
              : row.eoi
                ? <StatusBadge status={row.eoi.status} />
                : <span className="text-muted-foreground">—</span>
          )},
          { key: "siteVisitStatus", header: "Site Visit", render: (row) => <StatusBadge status={row.siteVisitStatus || "NOT_SCHEDULED"} /> },
          { key: "bookingStatus", header: "Booking", render: (row) => (
            row.journeyStatus === "BOOKED" || row.leadStatus === "BOOKED"
              ? <StatusBadge status="BOOKED" />
              : <span className="text-xs text-muted-foreground">Not booked</span>
          )},
          { key: "lockExpiresAt", header: "Lock", render: (row) => (
            <div className="flex flex-col items-start gap-1.5">
              {renderLockCell(row)}
              {showActivate(row) && (
                <Button
                  variant="gold"
                  size="sm"
                  loading={activating && selectedLead?.id === row.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleActivate(row);
                  }}
                >
                  Activate
                </Button>
              )}
            </div>
          )},
          { key: "createdAt", header: "Date", render: (row) => formatDate(row.createdAt) },
        ]}
        data={leads}
        loading={isLoading && leads.length === 0}
        emptyTitle="No leads yet"
        emptyDescription="Submit an EOI to register your first lead"
        onRowClick={openLead}
        filters={filterBar}
      />
      )}
      </div>

      {!leadsFailed && leadTotal > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
          <span>
            Showing {(leadPage - 1) * leadPageSize + 1}–{Math.min(leadPage * leadPageSize, leadTotal)} of {leadTotal}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={leadPage <= 1} onClick={() => setLeadPage((page) => Math.max(1, page - 1))}>
              Previous
            </Button>
            <span className="self-center">Page {leadPage} of {leadPageCount}</span>
            <Button variant="outline" size="sm" disabled={leadPage >= leadPageCount} onClick={() => setLeadPage((page) => page + 1)}>
              Next
            </Button>
          </div>
        </div>
      )}

      <Drawer
        open={!!selectedLead}
        onClose={() => setSelectedLead(null)}
        title="Lead Details"
        className="max-w-full sm:max-w-lg"
      >
        {selectedLead && (
          <div className="space-y-6">
            <div>
              <h3 className="text-section-title">{selectedLead.customerName}</h3>
              {selectedLead.leadId && (
                <p className="mt-1 font-mono text-sm text-muted-foreground">
                  Lead ID: <span className="font-medium text-foreground">{selectedLead.leadId}</span>
                </p>
              )}
              <div className="flex items-center gap-2 mt-2">
                <StatusBadge status={selectedLead.intentType === "LEAD_ONLY" ? "LEAD_ONLY" : "EOI"} />
                {(() => {
                  const status = partnerVisibleJourneyStatus(
                    selectedLead.journeyStatus || selectedLead.leadStatus,
                  );
                  return status ? <StatusBadge status={status} /> : null;
                })()}
                {selectedLead.confirmationStatus &&
                selectedLead.confirmationStatus !== "PENDING" ? (
                  <StatusBadge status={selectedLead.confirmationStatus} />
                ) : null}
                {selectedLead.eoi && selectedLead.intentType !== "LEAD_ONLY" && <StatusBadge status={selectedLead.eoi.status} />}
              </div>
            </div>

            {canSendConfirmation(selectedLead) && (
              <Button
                variant="gold"
                loading={sendingConfirmation}
                onClick={() => handleSendConfirmation(selectedLead.id)}
              >
                <Send className="h-4 w-4" /> Send Confirmation
              </Button>
            )}

            {showActivate(selectedLead) && (
              <Button
                variant="gold"
                loading={activating}
                onClick={() => handleActivate(selectedLead)}
              >
                Activate
              </Button>
            )}

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-foreground">Contact</span>
                {!contactLocked(selectedLead) && !editingContact && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setEditEmail(selectedLead.customerEmail);
                      setEditMobile(selectedLead.customerMobile);
                      setEditingContact(true);
                    }}
                  >
                    <Pencil className="h-3 w-3" /> Edit
                  </Button>
                )}
              </div>
              {editingContact ? (
                <div className="space-y-3 rounded-lg border border-border p-3">
                  <Input
                    label="Email (optional)"
                    type="email"
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                  />
                  <Input
                    label="Mobile"
                    type="tel"
                    value={editMobile}
                    onChange={(e) => setEditMobile(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    India: 10 digits. Other countries: include + and country code, for example +14155552671.
                  </p>
                  <div className="flex gap-2">
                    <Button variant="gold" size="sm" loading={savingContact} onClick={handleSaveContact}>
                      Save
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={savingContact}
                      onClick={() => {
                        setEditingContact(false);
                        setEditEmail(selectedLead.customerEmail);
                        setEditMobile(selectedLead.customerMobile);
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <>
              <div className="flex items-center gap-3 text-sm">
                <Mail className="h-4 w-4 text-muted-foreground" />
                <span>{selectedLead.customerEmail?.trim() || "Not provided"}</span>
                {selectedLead.customerEmail?.trim() ? (
                  <Button variant="ghost" size="sm" onClick={() => copyEmail(selectedLead.customerEmail)}>
                    <Copy className="h-3 w-3" />
                  </Button>
                ) : null}
              </div>
              <div className="flex items-center gap-3 text-sm">
                <Phone className="h-4 w-4 text-muted-foreground" />
                <span>{selectedLead.customerMobile}</span>
              </div>
                </>
              )}
              {selectedLead.city && (
                <div className="flex items-center gap-3 text-sm">
                  <MapPin className="h-4 w-4 text-muted-foreground" />
                  <span>{selectedLead.city}</span>
                </div>
              )}
            </div>

            <div className="rounded-lg bg-blue-50 p-4 space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Project</span><span className="font-medium">{selectedLead.project.name}</span></div>
              {selectedLead.configuration && <div className="flex justify-between"><span className="text-muted-foreground">Configuration</span><span className="font-medium">{selectedLead.configuration}</span></div>}
              {selectedLead.budget && <div className="flex justify-between"><span className="text-muted-foreground">Budget</span><span className="font-medium">{selectedLead.budget}</span></div>}
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Site Visit</span>
                <StatusBadge status={selectedLead.siteVisitStatus || "NOT_SCHEDULED"} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Booking</span>
                {selectedLead.journeyStatus === "BOOKED" || selectedLead.leadStatus === "BOOKED"
                  ? <StatusBadge status="BOOKED" />
                  : <span className="text-xs text-muted-foreground">Not booked</span>}
              </div>
              <div className="flex justify-between"><span className="text-muted-foreground">Registered</span><span className="font-medium">{formatDate(selectedLead.createdAt)}</span></div>
            </div>

            {selectedLead.lockStatus === "ACTIVE" && selectedLead.isActiveLockHolder ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                <div className="flex items-center gap-2 text-sm font-medium text-amber-900">
                  <Clock className="h-4 w-4" />
                  Active identity lock
                </div>
                <p className="mt-2 font-mono text-lg font-semibold text-amber-800">
                  {lockCountdown(selectedLead.lockExpiresAt)}
                </p>
                <p className="mt-1 text-xs text-amber-700">
                  Other channel partners cannot register this phone/email until the timer ends.
                </p>
              </div>
            ) : selectedLead.lockStatus === "COOLDOWN" ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
                  <Lock className="h-4 w-4" />
                  Prior-CP cooldown
                </div>
                <p className="mt-2 text-sm text-slate-700">
                  You previously owned this lead during a lock. Reactivation is available in{" "}
                  {selectedLead.cooldownDaysRemaining ?? "—"} day
                  {(selectedLead.cooldownDaysRemaining ?? 0) === 1 ? "" : "s"}.
                </p>
              </div>
            ) : selectedLead.lockStatus === "EXPIRED" ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-4">
                <div className="flex items-center gap-2 text-sm font-medium text-rose-900">
                  <Clock className="h-4 w-4" />
                  Lock expired
                </div>
                <p className="mt-1 text-xs text-rose-700">
                  {selectedLead.canActivate
                    ? "You can activate this lead and punch it again for an available project."
                    : "Another partner may currently hold the identity lock."}
                </p>
              </div>
            ) : null}

            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Layers3 className="h-4 w-4 text-gold" />
                <h4 className="text-sm font-semibold text-foreground">Map to another project</h4>
              </div>
              <p className="text-xs text-muted-foreground">
                Add the same customer to another project you have access to (EOI if open, Lead if closed).
              </p>
              {selectedLead.availableProjects?.length ? (
                <div className="space-y-3">
            <Select
                    label="Project"
                    value={mapProjectId}
                    onChange={(e) => setMapProjectId(e.target.value)}
                    options={[
                      { value: "", label: "Select project…" },
                      ...selectedLead.availableProjects.map((project) => ({
                        value: project.id,
                        label: `${project.name} (${project.action === "EOI" ? "EOI" : "Lead"})`,
                      })),
                    ]}
                  />
                  <div className="flex justify-end">
                    <Button
                      variant="gold"
                      size="sm"
                      disabled={!mapProjectId}
                      onClick={() => {
                        const project = selectedLead.availableProjects?.find((p) => p.id === mapProjectId);
                        if (project) setCrossProject(project);
                      }}
                    >
                      {selectedLead.availableProjects.find((p) => p.id === mapProjectId)?.action === "EOI"
                        ? "Register EOI"
                        : "Punch Lead"}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-border bg-muted/40 p-3 space-y-1">
                  <p className="text-xs text-muted-foreground">
                    This phone/email is already mapped to every project available to you
                    {(selectedLead.mappedProjects?.length
                      ? `: ${selectedLead.mappedProjects.map((p) => p.name).join(", ")}`
                      : ".")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    To add another project, ask admin to assign you more projects, or use a customer that is not yet punched on those projects.
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-3">
              {selectedLead.siteVisitStatus === "COMPLETED" ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium text-foreground">Site Visit</p>
                    <StatusBadge status="COMPLETED" />
                  </div>
                  {selectedLead.siteVisitDate && (
                    <p className="text-sm text-muted-foreground">
                      Date: {formatDate(selectedLead.siteVisitDate)}
                    </p>
                  )}
                  {(() => {
                    if (!selectedLead.siteVisitDate) return null;
                    const doneAt = new Date(selectedLead.siteVisitDate).getTime();
                    if (!Number.isFinite(doneAt)) return null;
                    const relevanceMs = 15 * 86_400_000;
                    const expiresAt = doneAt + relevanceMs;
                    const remaining = Math.max(0, expiresAt - now);
                    const daysLeft = Math.ceil(remaining / 86_400_000);
                    const fresh = remaining > 0;
                    return (
                      <div
                        className={`rounded-md border px-3 py-2 text-xs ${
                          fresh
                            ? "border-sky-200 bg-sky-50 text-sky-900"
                            : "border-slate-200 bg-slate-50 text-slate-600"
                        }`}
                      >
                        <p className="font-semibold">
                          {fresh
                            ? `Relevance window · ${daysLeft} day${daysLeft === 1 ? "" : "s"} left`
                            : "Relevance window ended"}
                        </p>
                        <p className="mt-0.5 opacity-90">
                          Display only — does not block punching. Shows how recent this site visit is
                          (15 days from completion).
                        </p>
                        {fresh ? (
                          <p className="mt-1 font-mono font-medium">
                            {lockCountdown(new Date(expiresAt).toISOString())}
                          </p>
                        ) : null}
                      </div>
                    );
                  })()}
                  <p className="text-xs text-emerald-700">
                    Completed when confirmed by reception. Full history is available in Admin.
                  </p>
                </div>
              ) : (
                <>
                  <Input
                    type="date"
                    label="Site Visit Scheduled"
                    value={siteVisitDate}
                    onChange={async (e) => {
                      const date = e.target.value;
                      const previous = siteVisitDate;
                      setSiteVisitDate(date);
                      try {
                        const res = await fetch(`/api/partner/leads/${selectedLead.id}`, {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          credentials: "include",
                          body: JSON.stringify(date
                            ? { siteVisitStatus: "SCHEDULED", siteVisitDate: date }
                            : { siteVisitStatus: "NOT_SCHEDULED", siteVisitDate: null }),
                        });
                        const updated = await parsePartnerApiResponse(res);
                        if (!res.ok) throw new Error(partnerApiFailureMessage(res, updated, "update the site visit"));
                        await qc.invalidateQueries({ queryKey: ["partner", "leads"] });
                        setSelectedLead({
                          ...selectedLead,
                          siteVisitStatus: typeof updated.siteVisitStatus === "string" ? updated.siteVisitStatus : (date ? "SCHEDULED" : "NOT_SCHEDULED"),
                          siteVisitDate: typeof updated.siteVisitDate === "string" ? updated.siteVisitDate : null,
                        });
                        addToast({
                          type: "success",
                          title: date ? "Site visit scheduled" : "Site visit cleared",
                        });
                      } catch (err) {
                        setSiteVisitDate(previous);
                        addToast({
                          type: "error",
                          title: "Site visit not saved",
                          message: partnerCatchMessage(err, "update the site visit"),
                        });
                      }
                    }}
                  />
                  <p className="text-xs text-muted-foreground">
                    Pick a date to schedule. Status becomes Completed only when reception confirms the visit.
                  </p>
                  {selectedLead.siteVisitStatus === "SCHEDULED" && (
                    <div className="flex items-center gap-2">
                      <StatusBadge status="SCHEDULED" />
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={async () => {
                          try {
                            const res = await fetch(`/api/partner/leads/${selectedLead.id}`, {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              credentials: "include",
                              body: JSON.stringify({
                                siteVisitStatus: "NOT_SCHEDULED",
                                siteVisitDate: null,
                              }),
                            });
                            const updated = await parsePartnerApiResponse(res);
                            if (!res.ok) throw new Error(partnerApiFailureMessage(res, updated, "clear the site visit"));
                            setSiteVisitDate("");
                            await qc.invalidateQueries({ queryKey: ["partner", "leads"] });
                            setSelectedLead({
                              ...selectedLead,
                              siteVisitStatus: "NOT_SCHEDULED",
                              siteVisitDate: null,
                            });
                            addToast({ type: "success", title: "Site visit cleared" });
                          } catch (err) {
                            addToast({
                              type: "error",
                              title: "Site visit not cleared",
                              message: partnerCatchMessage(err, "clear the site visit"),
                            });
                          }
                        }}
                      >
                        Clear
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>

            {selectedLead.notes && (
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Notes</p>
                <p className="text-sm text-foreground">{selectedLead.notes}</p>
              </div>
            )}
          </div>
        )}
      </Drawer>

      {selectedLead && crossProject?.action === "EOI" && (
        <SubmitEOIModal
          open
          onOpenChange={(open) => {
            if (!open) {
              setCrossProject(null);
              setMapProjectId("");
              qc.invalidateQueries({ queryKey: ["partner", "leads"] });
            }
          }}
          projectId={crossProject.id}
          projectName={crossProject.name}
          eoiFormFiller={crossProject.eoiFormFiller}
          reactivate={Boolean(selectedLead.canActivate)}
          initialLead={{
            customerName: selectedLead.customerName,
            mobile: selectedLead.customerMobile,
            email: selectedLead.customerEmail,
            configuration: selectedLead.configuration,
            fosName: selectedLead.fosName || undefined,
            budget: selectedLead.budget,
            city: selectedLead.city,
            notes: selectedLead.notes,
          }}
          onMapToProject={(project) => setCrossProject(project)}
        />
      )}

      {selectedLead && crossProject?.action === "LEAD_ONLY" && (
        <PunchLeadModal
          open
          onOpenChange={(open) => {
            if (!open) {
              setCrossProject(null);
              setMapProjectId("");
              qc.invalidateQueries({ queryKey: ["partner", "leads"] });
            }
          }}
          projectId={crossProject.id}
          projectName={crossProject.name}
          reactivate={Boolean(selectedLead.canActivate)}
          initialLead={{
            customerName: selectedLead.customerName,
            mobile: selectedLead.customerMobile,
            email: selectedLead.customerEmail,
            configuration: selectedLead.configuration,
            fosName: selectedLead.fosName || undefined,
            budget: selectedLead.budget,
            city: selectedLead.city,
            notes: selectedLead.notes,
          }}
          onMapToProject={(project) => setCrossProject(project)}
        />
      )}
    </div>
  );
}

export default function PartnerLeadsPage() {
  return (
    <Suspense fallback={<LoadingSkeleton rows={8} />}>
      <PartnerLeadsContent />
    </Suspense>
  );
}
