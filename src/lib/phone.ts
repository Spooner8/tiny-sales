import { isSupportedCountry, parsePhoneNumberFromString } from "libphonenumber-js/min";

/**
 * A phone number as it should be read: "0791234567" becomes "079 123 45 67",
 * "+41791234567" or "0041791234567" becomes "+41 79 123 45 67". Only numbers
 * typed without any separators are touched; one with spaces, slashes or dashes
 * was formatted by whoever entered it and stays as it is, and so does
 * anything that isn't a valid number for `country` (where the customer lives,
 * which decides how a number without a country code is read).
 */
export function formatPhone(number: string, country: string): string {
  const typed = number.trim();
  if (!/^\+?\d+$/.test(typed)) return number;
  const international = typed.startsWith("+") || typed.startsWith("00");
  const parsed = parsePhoneNumberFromString(
    typed.replace(/^00/, "+"),
    isSupportedCountry(country) ? country : undefined,
  );
  if (!parsed?.isValid()) return number;
  return international ? parsed.formatInternational() : parsed.formatNational();
}

function digits(text: string): string {
  return text.replace(/\D/g, "");
}

/**
 * Whether a search finds a phone number however its spaces are set, so
 * "0791234567" finds "079 123 45 67" and the other way round. Only for
 * queries that look like a phone number, not for words with a digit in them.
 */
export function phoneMatches(number: string | null, query: string): boolean {
  const needle = digits(query);
  if (!number || needle === "" || !/^[\d\s+/'()-]+$/.test(query.trim())) return false;
  return digits(number).includes(needle);
}
