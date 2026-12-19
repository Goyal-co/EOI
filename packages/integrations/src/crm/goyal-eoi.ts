import type { CRMProvider } from "../types";
import { logger, redactPhone } from "@goyal/logger";

const INDIAN_MOBILE = /^[6-9]\d{9}$/;

/** CRM stores Indian mobiles as 10 digits; foreign numbers keep country-code digits. */
function crmPhoneDigits(phone: string): string {
  const digits = String(phone || "").replace(/\D/g, "");
  if (INDIAN_MOBILE.test(digits)) return digits;
  if (digits.length === 12 && digits.startsWith("91") && INDIAN_MOBILE.test(digits.slice(2))) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith("0") && INDIAN_MOBILE.test(digits.slice(1))) {
    return digits.slice(1);
  }
  return digits;
}

type GoyalEoiPayload = {
  fullName: string;
  phone: string;
  email?: string;
  projectName?: string;
  projectId?: string;
  city?: string;
  dateOfBirth?: string;
  maritalStatus?: string;
  nationality?: string;
  communicationAddress?: string;
  permanentAddress?: string;
  occupation?: string;
  organizationName?: string;
  designation?: string;
  sourceOfFund?: string;
  sourceOfEnquiry?: string;
  /** Preferred CRM source tab (e.g. walk_in). Server may override. */
  source?: string;
  /** Partner Portal public lead id (EOI-… / LEAD-…) — used to differentiate from Presales CRM leads. */
  leadId?: string;
  notes?: string;
  channelPartnerId?: string;
  channelPartnerName?: string;
  channelPartnerMobile?: string;
  intentType?: string;
  fosName?: string;
  projectHistory?: unknown;
  siteVisitHistory?: unknown;
  bookingHistory?: unknown;
};

function baseUrl() {
  return (process.env.GOYAL_CRM_API_URL || "https://goyalhariyanacrm.in/api").replace(/\/$/, "");
}

function apiKey() {
  return process.env.EOI_API_KEY?.trim() || "";
}

function str(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t || undefined;
}

function compact(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "string" && v.trim() === "") continue;
    out[k] = typeof v === "string" ? v.trim() : v;
  }
  return out;
}

/** Map flexible EOI_CP lead/EOI fields → Goyal CRM webhook body. */
export function mapToGoyalEoiPayload(data: Record<string, unknown>): GoyalEoiPayload | null {
  const fullName =
    str(data.fullName) ||
    str(data.customerName) ||
    "EOI Lead";
  const phoneRaw =
    str(data.phone) ||
    str(data.mobile) ||
    str(data.customerMobile) ||
    str(data.customerPhone);
  const phone = phoneRaw ? crmPhoneDigits(phoneRaw) : "";

  if (!phone) return null;

  const publicLeadId = str(data.leadId) || str(data.publicLeadId);
  const baseEnquiry =
    str(data.sourceOfEnquiry) ||
    (str(data.intentType) === "LEAD_ONLY" ? "Partner Portal Lead" : "Partner Portal EOI");
  // Embed Partner Portal lead id so CRM rows stay distinguishable from Presales sources.
  const sourceOfEnquiry =
    publicLeadId && !baseEnquiry.includes(publicLeadId)
      ? `${baseEnquiry} [${publicLeadId}]`
      : baseEnquiry;
  const baseNotes = str(data.notes);
  const historyBits = [
    publicLeadId && !(baseNotes || "").includes(publicLeadId)
      ? `Partner Lead ID: ${publicLeadId}`
      : null,
    str(data.intentType) ? `Intent: ${str(data.intentType)}` : null,
    str(data.channelPartnerName) || str(data.cpName)
      ? `CP: ${str(data.channelPartnerName) || str(data.cpName)}${
          str(data.channelPartnerId) || str(data.cpId)
            ? ` (${str(data.channelPartnerId) || str(data.cpId)})`
            : ""
        }`
      : null,
    str(data.channelPartnerMobile) || str(data.cpMobile)
      ? `CP mobile: ${str(data.channelPartnerMobile) || str(data.cpMobile)}`
      : null,
    str(data.fosName) ? `FOS: ${str(data.fosName)}` : null,
  ].filter(Boolean);
  const notes = [...(baseNotes ? [baseNotes] : []), ...historyBits]
    .filter(Boolean)
    .join(" | ");

  return {
    fullName,
    phone,
    email: str(data.email) || str(data.customerEmail),
    projectName: str(data.projectName),
    projectId: str(data.projectId) || str(data.crmProjectId),
    city: str(data.city),
    dateOfBirth: str(data.dateOfBirth) || str(data.dob),
    maritalStatus: str(data.maritalStatus),
    nationality: str(data.nationality) || "Indian",
    communicationAddress:
      str(data.communicationAddress) ||
      str(data.currentAddress) ||
      str(data.address),
    permanentAddress: str(data.permanentAddress) || str(data.currentAddress),
    occupation: str(data.occupation),
    organizationName: str(data.organizationName) || str(data.companyName),
    designation: str(data.designation) || str(data.fosName),
    sourceOfFund: str(data.sourceOfFund),
    sourceOfEnquiry,
    source: str(data.source),
    leadId: publicLeadId,
    notes: notes || undefined,
    channelPartnerId: str(data.channelPartnerId) || str(data.cpId),
    channelPartnerName: str(data.channelPartnerName) || str(data.cpName),
    channelPartnerMobile: str(data.channelPartnerMobile) || str(data.cpMobile),
    intentType: str(data.intentType),
    fosName: str(data.fosName),
    projectHistory: Array.isArray(data.projectHistory) ? data.projectHistory : undefined,
    siteVisitHistory: Array.isArray(data.siteVisitHistory) ? data.siteVisitHistory : undefined,
    bookingHistory: Array.isArray(data.bookingHistory) ? data.bookingHistory : undefined,
  };
}

async function parseJson(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => "");
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { raw: text };
  }
}

function messageFromBody(body: unknown, fallback: string) {
  if (!body || typeof body !== "object") return fallback;
  const o = body as Record<string, unknown>;
  if (typeof o.message === "string") return o.message;
  if (Array.isArray(o.message)) return o.message.map(String).join(", ");
  if (typeof o.error === "string") return o.error;
  return fallback;
}

async function postWebhook(path: string, payload: GoyalEoiPayload, key: string) {
  const body = compact({
    ...(payload as unknown as Record<string, unknown>),
    api_key: key,
  });

  const res = await fetch(`${baseUrl()}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-EOI-Api-Key": key,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5_000),
  });

  const parsed = await parseJson(res);
  if (!res.ok) {
    throw new Error(messageFromBody(parsed, `Goyal CRM webhook failed (${res.status})`));
  }
  if (parsed && typeof parsed === "object" && (parsed as { success?: boolean }).success === false) {
    throw new Error(messageFromBody(parsed, "Goyal CRM webhook rejected"));
  }
  return parsed;
}

function looksLikeUuid(id: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function extractLeads(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) return payload as Array<Record<string, unknown>>;
  const obj = asRecord(payload);
  if (!obj) return [];
  for (const key of ["data", "leads", "items", "results", "rows"]) {
    if (Array.isArray(obj[key])) return obj[key] as Array<Record<string, unknown>>;
  }
  return [];
}

/** Prefer CRM UUID; fall back to leadCode. */
function crmIdFromResponse(body: unknown, phone: string): string | undefined {
  const o = asRecord(body);
  if (!o) return undefined;
  if (typeof o.id === "string" && looksLikeUuid(o.id)) return o.id;
  if (typeof o.leadCode === "string" && o.leadCode) return o.leadCode;
  if (o.duplicate) return `duplicate-${phone}`;
  return undefined;
}

/** Webhook create often returns only leadCode — resolve UUID via GET /eoi/leads. */
async function enrichCrmUuid(params: {
  key: string;
  phone: string;
  leadCode?: string;
}): Promise<string | undefined> {
  const digits = crmPhoneDigits(params.phone);
  const qs = new URLSearchParams({
    api_key: params.key,
    page: "1",
    limit: "10",
    ...(digits ? { phone: digits } : {}),
  });
  try {
    const res = await fetch(`${baseUrl()}/eoi/leads?${qs}`, {
      method: "GET",
      headers: { "X-EOI-Api-Key": params.key },
      signal: AbortSignal.timeout(5_000),
    });
    const body = await parseJson(res);
    if (!res.ok) return undefined;
    const leads = extractLeads(body);
    const match =
      (params.leadCode
        ? leads.find((l) => String(l.leadCode || "") === params.leadCode)
        : undefined) ||
      leads.find((l) => {
        const p = String(l.phone ?? "").replace(/\D/g, "");
        if (!digits || !p) return false;
        if (p === digits) return true;
        return INDIAN_MOBILE.test(digits) && p.endsWith(digits);
      });
    if (match && typeof match.id === "string" && looksLikeUuid(match.id)) {
      return match.id;
    }
  } catch (err) {
    logger.warn("crm.goyal", "enrichCrmUuid failed", undefined, err);
  }
  return undefined;
}

async function punch(data: Record<string, unknown>): Promise<{ success: boolean; crmId?: string }> {
  const key = apiKey();
  if (!key) {
    logger.warn("crm.goyal", "EOI_API_KEY not configured — skipping punch");
    return { success: false };
  }

  const payload = mapToGoyalEoiPayload(data);
  if (!payload) {
    logger.warn("crm.goyal", "missing phone — skipping punch", { keys: Object.keys(data) });
    return { success: false };
  }

  let body: unknown;
  try {
    body = await postWebhook("/webhooks/eoi", payload, key);
  } catch (err) {
    logger.warn("crm.goyal", "/webhooks/eoi failed, trying /eoi/create", undefined, err);
    body = await postWebhook("/eoi/create", payload, key);
  }

  const bodyObj = asRecord(body);
  const leadCode = typeof bodyObj?.leadCode === "string" ? bodyObj.leadCode : undefined;
  let crmId = crmIdFromResponse(body, payload.phone);

  if (!crmId || !looksLikeUuid(crmId)) {
    const enriched = await enrichCrmUuid({
      key,
      phone: payload.phone,
      leadCode: leadCode || (crmId?.startsWith("EOI-") ? crmId : undefined),
    });
    if (enriched) crmId = enriched;
  }

  logger.info("crm.goyal", "lead punched", {
    phone: redactPhone(payload.phone),
    projectName: payload.projectName,
    partnerLeadId: payload.leadId,
    crmId,
    leadCode,
    duplicate: Boolean(bodyObj?.duplicate),
  });

  return { success: true, crmId };
}

function partnerBearer() {
  return (
    process.env.BEARER_AUTHORIZATION?.trim() ||
    process.env.GOYAL_CRM_API_TOKEN?.trim() ||
    ""
  );
}

async function postSiteVisit(
  crmLeadId: string,
  payload: Record<string, unknown>,
  token: string,
) {
  const body = compact(payload);
  const res = await fetch(`${baseUrl()}/leads/${encodeURIComponent(crmLeadId)}/site-visit`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8_000),
  });
  const parsed = await parseJson(res);
  if (!res.ok) {
    // Fallback PATCH when site-visit route missing
    if (res.status === 404 || res.status === 405) {
      const patchRes = await fetch(`${baseUrl()}/leads/${encodeURIComponent(crmLeadId)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8_000),
      });
      const patchBody = await parseJson(patchRes);
      if (!patchRes.ok) {
        throw new Error(messageFromBody(patchBody, `Goyal CRM site-visit failed (${patchRes.status})`));
      }
      return patchBody;
    }
    throw new Error(messageFromBody(parsed, `Goyal CRM site-visit failed (${res.status})`));
  }
  return parsed;
}

async function syncSiteVisitPunch(
  data: Record<string, unknown>,
): Promise<{ success: boolean; crmId?: string }> {
  const token = partnerBearer();
  if (!token) {
    logger.warn(
      "crm.goyal",
      "BEARER_AUTHORIZATION / GOYAL_CRM_API_TOKEN not set — skipping site-visit punch",
    );
    return { success: false };
  }

  const crmLeadId =
    str(data.crmLeadId) ||
    str(data.goyalCrmId) ||
    str(data.id) ||
    (str(data.leadUuid) && looksLikeUuid(str(data.leadUuid)!) ? str(data.leadUuid) : undefined);

  let resolved = crmLeadId;
  if (!resolved || !looksLikeUuid(resolved)) {
    const key = apiKey();
    if (key && str(data.phone)) {
      resolved = await enrichCrmUuid({
        key,
        phone: str(data.phone)!,
        leadCode: str(data.leadCode),
      });
    }
  }
  if (!resolved) {
    logger.warn("crm.goyal", "site-visit skipped — no CRM lead UUID", {
      phone: redactPhone(str(data.phone) || ""),
      publicLeadId: str(data.leadId),
    });
    return { success: false };
  }

  const today = new Date().toISOString().slice(0, 10);
  const publicLeadId = str(data.leadId) || str(data.publicLeadId);
  const notes = [
    str(data.notes),
    str(data.visitingCpName) || str(data.visitingCpId)
      ? `Visiting CP: ${str(data.visitingCpName) || str(data.visitingCpId)}${
          str(data.visitingCpId) && str(data.visitingCpName) ? ` (${str(data.visitingCpId)})` : ""
        }`
      : null,
    str(data.visitingCpMobile) ? `CP mobile: ${str(data.visitingCpMobile)}` : null,
    str(data.salespersonName) ? `Sales: ${str(data.salespersonName)}` : null,
    publicLeadId ? `Partner Lead ID: ${publicLeadId}` : null,
    str(data.projectName) ? `Project: ${str(data.projectName)}` : null,
    str(data.projectId) ? `Project ID: ${str(data.projectId)}` : null,
    `Site visit at ${new Date().toISOString()}`,
  ]
    .filter(Boolean)
    .join(" — ");

  // Live CRM rejects leadId / projectId / projectName / *History on site-visit POST.
  const coreFlags = {
    siteVisit: true,
    siteVisitDate: str(data.siteVisitDate) || today,
    siteVisitDone: true,
    siteVisitDoneDate: str(data.siteVisitDoneDate) || today,
  };
  const fullPayload = compact({
    ...coreFlags,
    visitingCpId: str(data.visitingCpId) || str(data.channelPartnerId),
    visitingCpName: str(data.visitingCpName) || str(data.channelPartnerName),
    visitingCpMobile: str(data.visitingCpMobile) || str(data.channelPartnerMobile),
    salespersonId: str(data.salespersonId),
    salespersonName: str(data.salespersonName),
    notes: notes || undefined,
  });
  const minimalPayload = compact({
    ...coreFlags,
    notes: notes || undefined,
  });

  try {
    await postSiteVisit(resolved, fullPayload, token);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/should not exist/i.test(msg)) {
      await postSiteVisit(resolved, minimalPayload, token);
    } else {
      throw err;
    }
  }
  logger.info("crm.goyal", "site visit punched", {
    crmLeadId: resolved,
    partnerLeadId: publicLeadId,
    projectName: str(data.projectName),
  });
  return { success: true, crmId: resolved };
}

export const goyalCRMProvider: CRMProvider = {
  async syncLead(data) {
    return punch(data);
  },
  async syncEOI(data) {
    return punch({
      ...data,
      sourceOfEnquiry: str(data.sourceOfEnquiry) || "Customer EOI Portal",
    });
  },
  async syncSiteVisit(data) {
    return syncSiteVisitPunch(data);
  },
};
