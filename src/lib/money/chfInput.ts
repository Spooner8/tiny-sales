/** Amount for a price input, e.g. 1250 → "12.50". */
export function centsToChfString(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Lenient: anything unreadable counts as 0, e.g. for live previews. */
export function chfStringToCents(value: string): number {
  const parsed = Number.parseFloat(value.replace(",", "."));
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0;
}

/** Strict variant for a required price: null if empty or not a valid non-negative amount. */
export function parseRequiredChf(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+([.,]\d{1,2})?$/.test(trimmed)) return null;
  return chfStringToCents(trimmed);
}
