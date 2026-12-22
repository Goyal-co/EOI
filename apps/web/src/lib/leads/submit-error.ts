const TERSE_API_ERRORS: Record<string, string> = {
  Unauthorized: "Your session expired. Sign in again, then retry this action.",
  Forbidden: "You do not have permission to do this. Ask admin to check your partner account and project access.",
  "Internal server error": "The server could not complete this request. Wait a moment and try again. If it keeps failing, contact support with the time of this attempt.",
  "Channel Partner account not approved": "This channel partner account is not approved yet. Wait for admin approval, or contact support if you were already approved.",
  "Team member access is not active": "This team member login is inactive. Ask the channel partner owner to reactivate the account, then sign in again.",
  "Lead not found": "This lead was not found on your partner account. Refresh My Leads and open it again.",
  "EOI not found": "This EOI was not found on your partner account. Refresh My EOIs and open it again.",
  "Project not found": "This project was not found. Refresh the projects page and try again.",
  "Project not found or not assigned": "This project is not assigned to your partner account. Ask admin to assign it, then refresh the page.",
  "Request failed": "Could not load this page. Refresh and try again. If it keeps failing, sign in again.",
};

export function isBrowserNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return /failed to fetch|load failed|networkerror|network request failed/i.test(err.message);
}

export function clarifyPartnerErrorMessage(message: string, action?: string): string {
  const trimmed = message.trim();
  const mapped = TERSE_API_ERRORS[trimmed];
  if (mapped) {
    if (action && mapped.includes("retry this action")) {
      return mapped.replace("retry this action", action);
    }
    return mapped;
  }
  return trimmed;
}

export async function parsePartnerApiResponse(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(
      res.status >= 500
        ? "The server could not complete this request. Wait a moment and try again. If it keeps failing, contact support with the time of this attempt."
        : `The server returned an unexpected response (${res.status}). Refresh the page and try again.`,
    );
  }
}

export function partnerApiFailureMessage(
  res: Response,
  data: Record<string, unknown>,
  action: string,
): string {
  if (typeof data.error === "string" && data.error.trim()) {
    const clarified = clarifyPartnerErrorMessage(data.error, action);
    if (res.status === 401 && !/sign in again/i.test(clarified)) {
      return `${clarified} Sign in again, then ${action}.`;
    }
    return clarified;
  }
  if (res.status === 401) return `Your session expired. Sign in again, then ${action}.`;
  if (res.status === 403) {
    return `You do not have permission to ${action}. Ask admin to check your account and project access.`;
  }
  if (res.status === 404) return `The requested record was not found. Refresh the page and try again.`;
  if (res.status === 429) return `Too many attempts. Wait a minute, then ${action} again.`;
  if (res.status >= 500) return `The server could not ${action}. Wait a moment and try again.`;
  return `Could not ${action}. Check the form and try again.`;
}

export function partnerCatchMessage(err: unknown, action: string): string {
  if (isBrowserNetworkError(err)) {
    return `Could not reach the server while trying to ${action}. Check your internet connection and try again. If this page has been open a long time, refresh it first.`;
  }
  if (err instanceof Error && err.message.trim()) {
    return clarifyPartnerErrorMessage(err.message, action);
  }
  return `Could not ${action}. Refresh the page and try again.`;
}

function isInternalEmailFailure(message: string): boolean {
  const text = message.trim();
  if (!text) return true;
  if (text.startsWith("{") || text.startsWith("[")) return true;
  return /BREVO_API_KEY|brevo|api key|mock mode|\.env\.local|dev links|unauthorized|unauthorised|"code"|ENOTFOUND|ECONNREFUSED|ECONNRESET|fetch failed|status 401|status 403|status 500/i.test(text);
}

export function partnerConfirmationEmailFailure(emailError?: unknown, mocked?: unknown): string {
  if (mocked) {
    return "The lead was saved, but the confirmation email was not sent because email delivery is not configured. Open My Leads and resend confirmation after admin enables email, or share the confirmation with the customer another way.";
  }
  if (typeof emailError === "string" && emailError.trim() && !isInternalEmailFailure(emailError)) {
    return emailError.trim();
  }
  return "The lead was saved, but the confirmation email could not be sent. Open My Leads and resend confirmation. If it still fails, ask admin to check email delivery.";
}

export function customerNameFieldError(name: string): string | undefined {
  const trimmed = name.trim();
  if (!trimmed) return "Enter the customer's full name.";
  if (trimmed.length < 2) return "Customer name must be at least 2 characters.";
  return undefined;
}

export function emailFieldError(email: string, options?: { required?: boolean }): string | undefined {
  const trimmed = email.trim();
  if (!trimmed) {
    return options?.required ? "Enter the customer's email address." : undefined;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return "Enter a valid email address, for example name@email.com.";
  }
  return undefined;
}
