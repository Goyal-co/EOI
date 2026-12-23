/** Journey statuses that stay admin-only (not shown to channel partners). */
const HIDDEN_PARTNER_JOURNEY_STATUSES = new Set<string>();

/** Return status for partner UI badges/filters, or null when it should be hidden. */
export function partnerVisibleJourneyStatus(
  status?: string | null,
): string | null {
  if (!status) return null;
  if (HIDDEN_PARTNER_JOURNEY_STATUSES.has(status)) return null;
  // ACTIVE and legacy DRAFT are punched leads that did not wait for customer confirmation.
  if (status === "ACTIVE" || status === "DRAFT") return "PUNCHED";
  return status;
}

export function isPartnerHiddenJourneyStatus(status?: string | null): boolean {
  return Boolean(status && HIDDEN_PARTNER_JOURNEY_STATUSES.has(status));
}
