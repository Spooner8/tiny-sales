/**
 * The extra information on an article: the text picked from the presets and
 * what was typed, separated by a line break where both exist; empty if neither.
 */
export function combineNote(preset: string, typed: string): string {
  return [preset.trim(), typed.trim()].filter(Boolean).join("\n");
}

/**
 * Takes a stored note apart again: if its first line is one of the presets,
 * that line is the picked text and the rest what was typed.
 */
export function splitNote(stored: string, presets: string[]): { notePreset: string; note: string } {
  const [first, ...rest] = stored.split("\n");
  if (first !== "" && presets.includes(first)) return { notePreset: first, note: rest.join("\n") };
  return { notePreset: "", note: stored };
}
