"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Button, LoadingSkeleton, PublicPageCard } from "@goyal/ui";
import { CheckCircle, Mail, XCircle } from "lucide-react";

interface AcceptResult {
  intentType?: string | null;
  loginUrl?: string;
  leadId?: string | null;
  customerName?: string;
  customerEmail?: string;
  projectName?: string;
  alreadyAccepted?: boolean;
  passwordEmailed?: boolean;
  emailSent?: boolean;
  portalAccessBlocked?: boolean;
}

interface ConfirmContext {
  customerName: string;
  cpName: string;
  companyName?: string;
  project: { name: string; location: string };
  confirmationStatus: string | null;
  intentType?: string | null;
  leadId?: string | null;
}

function customerPortalLoginHref(loginUrl?: string) {
  if (loginUrl?.startsWith("http://") || loginUrl?.startsWith("https://")) return loginUrl;
  if (typeof window !== "undefined") {
    const host = window.location.hostname.toLowerCase();
    if (host.startsWith("leads.") || host.startsWith("partner.") || host.startsWith("admin.")) {
      const customerHost = host.replace(/^(leads|partner|admin)\./, "customer.");
      return `${window.location.protocol}//${customerHost}/login`;
    }
  }
  return loginUrl || "/customer/login";
}

export default function ConfirmAcceptPage() {
  const { token } = useParams<{ token: string }>();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AcceptResult | null>(null);
  const [context, setContext] = useState<ConfirmContext | null>(null);
  const requested = useRef(false);

  useEffect(() => {
    if (requested.current) return;
    requested.current = true;

    fetch(`/api/confirm/${token}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Invalid confirmation link");
        setContext(data);
        if (data.confirmationStatus === "ACCEPTED") {
          setResult({
            alreadyAccepted: true,
            intentType: data.intentType,
            leadId: data.leadId,
            customerName: data.customerName,
            projectName: data.project?.name,
            loginUrl: data.intentType === "LEAD_ONLY" ? undefined : "/customer/login",
            emailSent: true,
            passwordEmailed: false,
          });
        }
        if (data.confirmationStatus === "REJECTED") {
          setError("This invitation was already declined. Ask your Channel Partner to send a new invitation.");
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Something went wrong"))
      .finally(() => setLoading(false));
  }, [token]);

  const handleAccept = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/confirm/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "accept" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to confirm");
      setResult(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <PublicPageCard title="Loading...">
        <LoadingSkeleton rows={3} />
      </PublicPageCard>
    );
  }

  if (!result && context && !error) {
    return (
      <PublicPageCard title="Confirm your interest">
        <div className="text-center">
          <p className="text-muted-foreground">
            {context.customerName ? `Hello ${context.customerName}. ` : ""}
            {context.cpName || context.companyName || "Your Channel Partner"} registered your interest
            {context.project?.name ? ` in ${context.project.name}` : ""}.
          </p>
          <p className="mt-3 text-sm text-muted-foreground">
            Confirm only if you want this Channel Partner to represent you for this project.
          </p>
          <Button variant="gold" className="mt-6 w-full" loading={submitting} onClick={() => void handleAccept()}>
            Confirm
          </Button>
          <Link href={`/confirm/${token}/reject`} className="mt-3 block">
            <Button variant="outline" className="w-full" disabled={submitting}>
              This is not me
            </Button>
          </Link>
        </div>
      </PublicPageCard>
    );
  }

  if (error || !result) {
    return (
      <PublicPageCard title="Confirmation Failed">
        <div className="text-center">
          <XCircle className="h-12 w-12 text-error mx-auto mb-4" />
          <p className="text-muted-foreground">{error || "Something went wrong"}</p>
        </div>
      </PublicPageCard>
    );
  }

  const isLeadOnly = result.intentType === "LEAD_ONLY";
  const loginUrl = customerPortalLoginHref(result.loginUrl);

  return (
    <PublicPageCard title={isLeadOnly ? "Thank You" : "Confirmation Accepted"}>
      <div className="text-center">
        <div className="flex justify-center mb-4">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100">
            <CheckCircle className="h-8 w-8 text-emerald-600" />
          </div>
        </div>

        <p className="text-muted-foreground">
          {result.customerName ? `Thank you, ${result.customerName}. ` : "Thank you. "}
          {isLeadOnly
            ? "Your interest has been confirmed. Your Channel Partner has been notified and will contact you with next steps."
            : "Your Channel Partner association has been confirmed."}
        </p>

        {(result.leadId || result.projectName) && (
          <div className="mt-5 space-y-2 rounded-lg border border-border p-4 text-left text-sm">
            {result.projectName && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Project</span>
                <span className="font-medium text-foreground">{result.projectName}</span>
              </div>
            )}
            {result.leadId && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Lead ID</span>
                <span className="font-mono font-medium text-foreground">{result.leadId}</span>
              </div>
            )}
            {!isLeadOnly && result.customerEmail && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Login ID</span>
                <span className="font-medium text-foreground break-all">{result.customerEmail}</span>
              </div>
            )}
          </div>
        )}

        {result.portalAccessBlocked ? (
          <div className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-left">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
              <Mail className="h-4 w-4" />
              Customer Portal login was not created
            </div>
            <p className="mt-2 text-xs text-amber-800">
              This email already belongs to another portal account. Ask your Channel Partner to update the lead with a personal email so you can complete the EOI.
            </p>
          </div>
        ) : isLeadOnly ? (
          <div className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-left">
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
              <Mail className="h-4 w-4" />
              {result.emailSent === false ? "Interest confirmed" : "Confirmation email sent"}
            </div>
            <p className="mt-2 text-xs text-emerald-800">
              {result.emailSent === false
                ? "Your interest is confirmed. A thank-you email could not be delivered."
                : `A thank-you email has been sent${result.customerEmail ? ` to ${result.customerEmail}` : ""}.`}
              No Customer Portal login is required for a lead registration.
            </p>
          </div>
        ) : (
          <>
            <div className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-left">
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                <Mail className="h-4 w-4" />
                {result.emailSent === false
                  ? "Customer Portal login is ready"
                  : result.passwordEmailed === false
                    ? "Check your mail for your login ID"
                    : "Check your mail for your ID and password"}
              </div>
              <p className="mt-2 text-xs text-amber-800">
                {result.emailSent === false
                  ? "The login email could not be delivered. Use Forgot Password on the Customer Portal login page to set a password and complete your EOI form."
                  : result.passwordEmailed === false
                    ? "We have emailed your Customer Portal login ID. Sign in with your existing password, or reset it from the login page."
                    : `We have emailed your Customer Portal login ID and password${
                      result.customerEmail ? ` to ${result.customerEmail}` : ""
                    }. Use them to sign in and complete your EOI form.`}
              </p>
            </div>

            <Link href={loginUrl} className="mt-6 block">
              <Button variant="gold" className="w-full">
                Continue to Customer Login
              </Button>
            </Link>
          </>
        )}
      </div>
    </PublicPageCard>
  );
}
