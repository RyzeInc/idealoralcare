/** An email or US phone number in the form rxWaitlist stores it, or null if it is neither. */
export function normalizeWaitlistContact(input: string): { contact: string; channel: "email" | "phone" } | null {
  const value = input.trim();
  if (value.length > 254) return null;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) return { contact: value.toLowerCase(), channel: "email" };
  if (!/^[\d\s().+-]+$/.test(value)) return null;
  const digits = value.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return /^[2-9]\d{9}$/.test(digits) ? { contact: digits, channel: "phone" } : null;
}
