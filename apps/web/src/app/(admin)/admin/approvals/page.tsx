"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Card, StatusBadge, Button, EmptyState, LoadingSkeleton, PageHeader, Input, Select,
} from "@goyal/ui";
import { FileText, MapPin, User, Eye, Search, Clock } from "lucide-react";
import { usePendingEOIs } from "@/lib/hooks";
import type { PendingEOI } from "@/lib/types";
import { EoiVerificationDrawer } from "@/components/admin/eoi-verification-drawer";

const OVERDUE_HOURS = 48;

function waitingHours(value?: string | null) {
  if (!value) return 0;
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return 0;
  return Math.max(0, (Date.now() - time) / (60 * 60 * 1000));
}

function waitingLabel(hours: number) {
  if (hours < 1) return "Waiting less than an hour";
  if (hours < 24) {
    const rounded = Math.floor(hours);
    return `Waiting ${rounded} hour${rounded === 1 ? "" : "s"}`;
  }
  const days = Math.floor(hours / 24);
  return `Waiting ${days} day${days === 1 ? "" : "s"}`;
}

function AdminApprovalsContent() {
  const searchParams = useSearchParams();
  const { data, isLoading, isError, refetch } = usePendingEOIs();
  const eois = data || [];
  const [reviewId, setReviewId] = useState<string | null>(searchParams.get("id"));
  const [reviewData, setReviewData] = useState<PendingEOI | null>(null);
  const [search, setSearch] = useState(searchParams.get("q") || "");
  const [sort, setSort] = useState("oldest");
  const [cheque, setCheque] = useState("");
  const [openedDeepLink, setOpenedDeepLink] = useState<string | null>(null);

  useEffect(() => {
    const id = searchParams.get("id");
    if (!id || openedDeepLink === id) return;
    const match = eois.find((eoi) => eoi.id === id);
    setReviewId(id);
    setReviewData(match || null);
    setOpenedDeepLink(id);
  }, [searchParams, eois, openedDeepLink]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    const filtered = eois.filter((eoi) => {
      const uploaded = !!(eoi.chequeDoc || eoi.chequeUploaded);
      if (cheque === "uploaded" && !uploaded) return false;
      if (cheque === "missing" && uploaded) return false;
      if (!q) return true;
      const haystack = [eoi.customerName, eoi.customerEmail, eoi.customerMobile, eoi.project, eoi.cpName, eoi.referenceNumber]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (haystack.includes(q)) return true;
      return digits.length >= 4 && String(eoi.customerMobile || "").replace(/\D/g, "").includes(digits);
    });
    return [...filtered].sort((a, b) => {
      const aTime = a.submittedAt ? new Date(a.submittedAt).getTime() : 0;
      const bTime = b.submittedAt ? new Date(b.submittedAt).getTime() : 0;
      return sort === "newest" ? bTime - aTime : aTime - bTime;
    });
  }, [eois, search, cheque, sort]);

  const overdueCount = eois.filter((eoi) => waitingHours(eoi.submittedAt) >= OVERDUE_HOURS).length;

  const openReview = (eoi: PendingEOI) => {
    setReviewId(eoi.id);
    setReviewData(eoi);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="EOI Approvals"
        description={
          isLoading
            ? "Review and action pending Expression of Interest submissions"
            : `${eois.length} pending${overdueCount ? ` · ${overdueCount} waiting more than 2 days` : ""}`
        }
        breadcrumb={[
          { label: "Dashboard", href: "/admin" },
          { label: "Approvals" },
        ]}
      />

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer, mobile, ref, CP"
            className="pl-9"
            aria-label="Search pending approvals"
          />
        </div>
        <Select
          label=""
          aria-label="Sort approvals"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          options={[
            { value: "oldest", label: "Oldest first" },
            { value: "newest", label: "Newest first" },
          ]}
          className="w-40"
        />
        <Select
          label=""
          aria-label="Filter approvals by cheque"
          value={cheque}
          onChange={(e) => setCheque(e.target.value)}
          options={[
            { value: "", label: "All cheques" },
            { value: "uploaded", label: "Cheque uploaded" },
            { value: "missing", label: "Cheque missing" },
          ]}
          className="w-44"
        />
      </div>

      {isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : isError ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 text-red-800 px-4 py-3 text-sm">
          <span>Pending approvals could not be loaded.</span>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button>
        </div>
      ) : eois.length === 0 ? (
        <EmptyState
          title="No pending approvals"
          description="All EOIs have been reviewed. New submissions will appear here."
        />
      ) : visible.length === 0 ? (
        <EmptyState
          title="No matching approvals"
          description="Try a different search or cheque filter."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {visible.map((eoi) => {
            const hours = waitingHours(eoi.submittedAt);
            const overdue = hours >= OVERDUE_HOURS;
            const uploaded = !!(eoi.chequeDoc || eoi.chequeUploaded);
            return (
              <Card key={eoi.id} className={overdue ? "p-5 border-amber-300" : "p-5"}>
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="min-w-0">
                    <h3 className="font-semibold text-foreground">{eoi.customerName}</h3>
                    <p className="text-sm text-muted-foreground">{eoi.customerEmail?.trim() || "No email"}</p>
                    {eoi.referenceNumber && <p className="text-xs text-muted-foreground mt-0.5">{eoi.referenceNumber}</p>}
                  </div>
                  <StatusBadge status={eoi.status} />
                </div>

                <div className="space-y-2 text-sm mb-4">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <MapPin className="h-3.5 w-3.5" />
                    {eoi.project} — {eoi.projectLocation}
                  </div>
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <User className="h-3.5 w-3.5" />
                    CP: {eoi.cpName}
                  </div>
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <FileText className="h-3.5 w-3.5" />
                    {(eoi.documents?.length ?? 0)} document{(eoi.documents?.length ?? 0) !== 1 ? "s" : ""} attached
                    {" · "}
                    {uploaded ? "Cheque uploaded" : "Cheque missing"}
                  </div>
                  <div className={overdue ? "flex items-center gap-2 text-amber-700 font-medium" : "flex items-center gap-2 text-muted-foreground"}>
                    <Clock className="h-3.5 w-3.5" />
                    {waitingLabel(hours)}
                    {overdue ? " · Overdue" : ""}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Submitted {eoi.submittedAt ? new Date(eoi.submittedAt).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—"}
                  </p>
                </div>

                <Button size="sm" className="w-full" onClick={() => openReview(eoi)}>
                  <Eye className="h-4 w-4" /> Review & Action
                </Button>
              </Card>
            );
          })}
        </div>
      )}

      <EoiVerificationDrawer
        eoiId={reviewId}
        initialData={reviewData}
        onClose={() => { setReviewId(null); setReviewData(null); }}
      />
    </div>
  );
}

export default function AdminApprovalsPage() {
  return (
    <Suspense fallback={<LoadingSkeleton rows={4} />}>
      <AdminApprovalsContent />
    </Suspense>
  );
}
