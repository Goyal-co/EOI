"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  CustomerDashboard, AdminOverview, Project, ChannelPartner,
  Lead, PendingEOI, Notification, PartnerProject, PartnerEOI, Document,
} from "./types";
import {
  parsePartnerApiResponse,
  partnerApiFailureMessage,
  partnerCatchMessage,
} from "./leads/submit-error";

async function fetcher<T>(url: string): Promise<T> {
  try {
    const res = await fetch(url, { credentials: "include" });
    const data = await parsePartnerApiResponse(res);
    if (!res.ok) throw new Error(partnerApiFailureMessage(res, data, "load this page"));
    return data as T;
  } catch (err) {
    throw new Error(partnerCatchMessage(err, "load this page"));
  }
}

export function useNotifications() {
  return useQuery({
    queryKey: ["notifications"],
    queryFn: () => fetcher<{ notifications: Notification[]; unreadCount: number }>("/api/notifications"),
    refetchInterval: 30_000,
  });
}

export function useAdminOverview() {
  return useQuery({
    queryKey: ["admin", "overview"],
    queryFn: () => fetcher<AdminOverview>("/api/admin/analytics/overview"),
  });
}

export function useAdminProjects() {
  return useQuery({
    queryKey: ["admin", "projects"],
    queryFn: () => fetcher<Project[]>("/api/admin/projects"),
  });
}

export function useAdminCPs() {
  return useQuery({
    queryKey: ["admin", "cps"],
    queryFn: () => fetcher<ChannelPartner[]>("/api/admin/channel-partners"),
  });
}

export function useAdminLeads(filters?: Record<string, string>) {
  const params = new URLSearchParams(filters);
  return useQuery({
    queryKey: ["admin", "leads", filters],
    queryFn: () => fetcher<Lead[]>(`/api/admin/leads?${params}`),
  });
}

export function usePendingEOIs() {
  return useQuery({
    queryKey: ["admin", "pending-eois"],
    queryFn: () => fetcher<PendingEOI[]>("/api/admin/eois/pending"),
  });
}

export function usePartnerAnalytics(filters?: Record<string, string>) {
  const query = new URLSearchParams();
  if (filters) {
    for (const [key, value] of Object.entries(filters)) {
      if (value) query.set(key, value);
    }
  }
  const qs = query.toString();
  return useQuery({
    queryKey: ["partner", "analytics", qs],
    queryFn: () => fetcher<Record<string, { value: number; growth: number }>>(`/api/partner/analytics${qs ? `?${qs}` : ""}`),
  });
}

export function usePartnerProjects(options?: { slim?: boolean; refetchOnMount?: boolean | "always" }) {
  const slim = options?.slim === true;
  return useQuery({
    queryKey: ["partner", "projects", slim ? "slim" : "full"],
    queryFn: () =>
      fetcher<PartnerProject[]>(
        slim ? "/api/partner/projects?slim=1" : "/api/partner/projects",
      ),
    staleTime: slim ? 60_000 : 15_000,
    refetchOnMount: options?.refetchOnMount,
  });
}

/** Single assigned project with full assets (CREATIVE included for OPEN and CLOSED). */
export function usePartnerProject(projectId: string | undefined) {
  const id = Array.isArray(projectId) ? projectId[0] : projectId;
  return useQuery({
    queryKey: ["partner", "projects", "by-id", id],
    queryFn: () => fetcher<PartnerProject>(`/api/partner/projects?id=${encodeURIComponent(id!)}`),
    enabled: Boolean(id),
    staleTime: 10_000,
    retry: 2,
    refetchOnMount: "always",
  });
}

export function usePartnerFosNames(enabled = true) {
  return useQuery({
    queryKey: ["partner", "leads", "fosNames"],
    queryFn: async () => {
      const data = await fetcher<{ fosNames: string[] }>("/api/partner/leads?facet=fosNames");
      return data.fosNames;
    },
    enabled,
    staleTime: 60_000,
  });
}

export type PartnerLeadsPage = {
  items: Array<Record<string, unknown>>;
  total: number;
  page: number;
  pageSize: number;
};

export function usePartnerLeads(filters?: Record<string, string>) {
  const params = new URLSearchParams(filters);
  if (!params.has("pageSize")) params.set("pageSize", "40");
  return useQuery({
    queryKey: ["partner", "leads", Object.fromEntries(params.entries())],
    queryFn: async () => {
      const data = await fetcher<Array<Record<string, unknown>> | PartnerLeadsPage>(`/api/partner/leads?${params}`);
      if (Array.isArray(data)) {
        return { items: data, total: data.length, page: 1, pageSize: data.length } satisfies PartnerLeadsPage;
      }
      return data;
    },
    placeholderData: (previous) => previous,
  });
}

export function usePartnerEOIs(status?: string) {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  return useQuery({
    queryKey: ["partner", "eois", status || "all"],
    queryFn: () => fetcher<PartnerEOI[]>(`/api/partner/eois${query}`),
  });
}

export function useCustomerDashboard(eoiId?: string | null) {
  const query = eoiId ? `?eoiId=${eoiId}` : "";
  return useQuery({
    queryKey: ["customer", "dashboard", eoiId || "default"],
    queryFn: () => fetcher<CustomerDashboard>(`/api/customer/dashboard${query}`),
  });
}

export function useCustomerEOI(eoiId?: string | null) {
  const query = eoiId ? `?eoiId=${encodeURIComponent(eoiId)}` : "";
  return useQuery({
    queryKey: ["customer", "eoi", eoiId || "default"],
    queryFn: () => fetcher<{
      id: string;
      status: string;
      filledBy?: "CUSTOMER" | "CP";
      formData?: Record<string, unknown>;
      submittedAt?: string | null;
      approvedAt?: string | null;
      adminRemarks?: string | null;
      rejectionReason?: string | null;
      referenceNumber?: string | null;
      confirmationNumber?: string | null;
      lead?: { customerName: string; customerEmail: string; customerMobile: string; configuration?: string; budget?: string; city?: string };
      project?: { name: string; eoiRules?: { requiredDocuments?: string[] }[] };
      documents?: Document[];
      approvalActions?: { id?: string; action: string; remarks?: string; createdAt: string }[];
    } | null>(`/api/customer/eoi${query}`),
  });
}

export function useCustomerDocuments(eoiId?: string | null) {
  const query = eoiId ? `?eoiId=${encodeURIComponent(eoiId)}` : "";
  return useQuery({
    queryKey: ["customer", "documents", eoiId || "default"],
    queryFn: () => fetcher<Document[]>(`/api/customer/documents${query}`),
  });
}

export function useMarkNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { ids?: string[]; markAll?: boolean }) =>
      fetch("/api/notifications", { method: "PATCH", body: JSON.stringify(data) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
}
