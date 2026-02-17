export function digitsOnly(str = "") {
  return String(str).replace(/\D+/g, "");
}

/**
 * Master key is 7 digits only (per your Lightspeed data).
 * - If user enters +5016160787 => becomes 6160787
 * - If user enters 5016160787 => becomes 6160787
 * - If user enters 6160787 => stays 6160787
 */
export function normalizeTo7Digits(input) {
  const d = digitsOnly(input);
  if (!d) return "";
  if (d.length === 7) return d;
  // If they typed Belize country code +501 (or 501) + 7 digits
  if (d.length === 10 && d.startsWith("501")) return d.slice(3);
  // If they typed longer, take last 7 digits as fallback
  if (d.length > 7) return d.slice(-7);
  // If shorter than 7, return as-is (caller can treat as invalid)
  return d;
}

export function isValid7Digits(phone7) {
  return /^\d{7}$/.test(phone7);
}
