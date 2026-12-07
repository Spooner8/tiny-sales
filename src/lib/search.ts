/**
 * Free-text match, not case sensitive. A "*" stands for any text in between,
 * so "Arden*M*Schwarz" finds "Arden - M / Schwarz"; without one the query
 * must appear as typed.
 */
export function matchesText(text: string, query: string): boolean {
  const haystack = text.toLowerCase();
  let from = 0;
  for (const part of query.trim().toLowerCase().split("*")) {
    if (!part) continue;
    const at = haystack.indexOf(part, from);
    if (at < 0) return false;
    from = at + part.length;
  }
  return true;
}
