/**
 * The extra information on an article: the text picked from the presets and
 * what was typed, separated by a line break where both exist; empty if neither.
 */
export function combineNote(preset: string, typed: string): string {
  return [preset.trim(), typed.trim()].filter(Boolean).join("\n");
}
