/** Defaults when SystemSettings has not overridden lead punch blocking. */
export const DEFAULT_LOCK_DAYS = 15;
export const DEFAULT_COOLDOWN_DAYS = 7;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const COUNTRY_DIALS = [
  { iso: "IN", dial: "91", label: "India (+91)", nationalMin: 10, nationalMax: 10 },
  { iso: "AE", dial: "971", label: "UAE (+971)", nationalMin: 8, nationalMax: 9 },
  { iso: "US", dial: "1", label: "United States (+1)", nationalMin: 10, nationalMax: 10 },
  { iso: "GB", dial: "44", label: "United Kingdom (+44)", nationalMin: 9, nationalMax: 10 },
  { iso: "SG", dial: "65", label: "Singapore (+65)", nationalMin: 8, nationalMax: 8 },
  { iso: "AU", dial: "61", label: "Australia (+61)", nationalMin: 9, nationalMax: 9 },
  { iso: "CA", dial: "1", label: "Canada (+1)", nationalMin: 10, nationalMax: 10 },
  { iso: "SA", dial: "966", label: "Saudi Arabia (+966)", nationalMin: 9, nationalMax: 9 },
  { iso: "QA", dial: "974", label: "Qatar (+974)", nationalMin: 8, nationalMax: 8 },
  { iso: "KW", dial: "965", label: "Kuwait (+965)", nationalMin: 8, nationalMax: 8 },
  { iso: "OM", dial: "968", label: "Oman (+968)", nationalMin: 8, nationalMax: 8 },
  { iso: "BH", dial: "973", label: "Bahrain (+973)", nationalMin: 8, nationalMax: 8 },
  { iso: "MY", dial: "60", label: "Malaysia (+60)", nationalMin: 9, nationalMax: 10 },
  { iso: "NP", dial: "977", label: "Nepal (+977)", nationalMin: 10, nationalMax: 10 },
  { iso: "BD", dial: "880", label: "Bangladesh (+880)", nationalMin: 10, nationalMax: 10 },
  { iso: "LK", dial: "94", label: "Sri Lanka (+94)", nationalMin: 9, nationalMax: 9 },
  { iso: "DE", dial: "49", label: "Germany (+49)", nationalMin: 10, nationalMax: 12 },
  { iso: "FR", dial: "33", label: "France (+33)", nationalMin: 9, nationalMax: 9 },
] as const;

export type CountryDial = (typeof COUNTRY_DIALS)[number]["dial"];

const INDIAN_MOBILE = /^[6-9]\d{9}$/;
const E164 = /^\+[1-9]\d{7,14}$/;

function digitsOnly(value: string): string {
  return String(value || "").replace(/\D/g, "");
}

function countryByDial(dial: string) {
  return COUNTRY_DIALS.find((c) => c.dial === dial) || COUNTRY_DIALS[0];
}

/** Compose a stored mobile: India stays 10 digits; other countries use + and country code. */
export function composeMobile(dial: string, national: string): string {
  const digits = digitsOnly(national).replace(/^0+/, "");
  if ((dial || "91") === "91") {
    const national = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
    return national.slice(-10);
  }
  return `+${dial}${digits}`;
}

export function splitMobile(mobile: string): { dial: string; national: string } {
  const raw = String(mobile || "").trim();
  const digits = digitsOnly(raw);
  if (!digits) return { dial: "91", national: "" };

  if (raw.startsWith("+") || digits.length > 10) {
    const foreign = [...COUNTRY_DIALS]
      .filter((c) => c.iso !== "IN")
      .sort((a, b) => b.dial.length - a.dial.length)
      .find((c) => digits.startsWith(c.dial) && digits.length > c.dial.length);
    if (foreign && !(digits.startsWith("91") && digits.length === 12)) {
      return { dial: foreign.dial, national: digits.slice(foreign.dial.length) };
    }
  }

  if (digits.length === 12 && digits.startsWith("91") && INDIAN_MOBILE.test(digits.slice(2))) {
    return { dial: "91", national: digits.slice(2) };
  }
  if (digits.length === 11 && digits.startsWith("0") && INDIAN_MOBILE.test(digits.slice(1))) {
    return { dial: "91", national: digits.slice(1) };
  }
  return { dial: "91", national: digits.slice(-10) };
}

/**
 * Normalize mobiles for storage and lookup.
 * Indian numbers stay as 10 digits for backward compatibility.
 * Foreign numbers keep a leading + and country code so they are not truncated.
 */
export function normalizeMobile(mobile: string): string {
  const raw = String(mobile || "").trim();
  const digits = digitsOnly(raw);
  if (!digits) return "";

  if (INDIAN_MOBILE.test(digits)) return digits;
  if (digits.length === 12 && digits.startsWith("91") && INDIAN_MOBILE.test(digits.slice(2))) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith("0") && INDIAN_MOBILE.test(digits.slice(1))) {
    return digits.slice(1);
  }
  if (raw.startsWith("+") || digits.length > 10) {
    return `+${digits}`;
  }
  return digits;
}

export function isValidMobile(mobile: string): boolean {
  const normalized = normalizeMobile(mobile);
  return INDIAN_MOBILE.test(normalized) || E164.test(normalized);
}

export function isIndianMobile(mobile: string): boolean {
  return INDIAN_MOBILE.test(normalizeMobile(mobile));
}

export function mobileFieldError(dial: string, national: string): string | null {
  const country = countryByDial(dial || "91");
  const digits = digitsOnly(national).replace(/^0+/, "");
  if (!digits) return "Enter the customer mobile number.";
  if (country.iso === "IN") {
    const national = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
    if (!INDIAN_MOBILE.test(national) || national.length !== 10) {
      return "Enter a 10-digit Indian mobile number starting with 6, 7, 8, or 9. Keep +91 in the country-code box.";
    }
    return null;
  }
  const countryName = country.label.replace(/\s*\(\+\d+\)/, "");
  if (digits.length < country.nationalMin || digits.length > country.nationalMax) {
    const lengthHint =
      country.nationalMin === country.nationalMax
        ? `${country.nationalMin} digits`
        : `${country.nationalMin} to ${country.nationalMax} digits`;
    return `Enter the ${countryName} mobile number without the country code (${lengthHint}).`;
  }
  return isValidMobile(composeMobile(country.dial, digits))
    ? null
    : `Enter a valid ${countryName} mobile number for ${country.label}.`;
}

export function phoneLockWindowMs(days = DEFAULT_LOCK_DAYS) {
  return Math.max(1, days) * MS_PER_DAY;
}

export function priorCpCooldownMs(days = DEFAULT_COOLDOWN_DAYS) {
  return Math.max(0, days) * MS_PER_DAY;
}

export function daysRemainingUntil(unlockAt: Date, now = new Date()): number {
  return Math.max(1, Math.ceil((unlockAt.getTime() - now.getTime()) / MS_PER_DAY));
}

/** @deprecated Use DEFAULT_LOCK_DAYS — kept for older imports. */
export const LOCK_DAYS = DEFAULT_LOCK_DAYS;
/** @deprecated Use DEFAULT_COOLDOWN_DAYS — kept for older imports. */
export const COOLDOWN_DAYS = DEFAULT_COOLDOWN_DAYS;
