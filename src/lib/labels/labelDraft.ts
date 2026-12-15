import type { LabelGridConfig } from "./buildPages";

// The label sheet being put together is kept per computer until "Neue
// Etiketten", so an article can be corrected in between without losing it.

const STORAGE_KEY = "tiny-sales-labels";

export interface LabelDraftEntry {
  /**
   * The article is looked up anew each time, so a corrected name or price is
   * what gets printed. By article number, which never changes, rather than by
   * id: the database can be another one by then.
   */
  articleCode: string;
  quantity: number;
}

export interface LabelDraft {
  entries: LabelDraftEntry[];
  config: LabelGridConfig;
  /** Position of the first label on the sheet, from 1. */
  startOffset: number;
  /** Id of the chosen template; empty for none. */
  templateId: string;
}

export const DEFAULT_LABEL_CONFIG: LabelGridConfig = {
  paperSize: "A4",
  orientation: "portrait",
  columns: 2,
  rows: 5,
  labelWidthMm: 90,
  labelHeightMm: 50,
  gapXMm: 3,
  gapYMm: 3,
  marginXMm: 10,
  marginYMm: 10,
};

export function loadLabelDraft(): LabelDraft {
  let stored: Partial<LabelDraft> = {};
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<LabelDraft>;
  } catch {
    // Unreadable: starts with an empty sheet.
  }
  return {
    entries: Array.isArray(stored.entries) ? stored.entries : [],
    config: { ...DEFAULT_LABEL_CONFIG, ...stored.config },
    startOffset: stored.startOffset ?? 1,
    templateId: stored.templateId ?? "",
  };
}

export function saveLabelDraft(draft: LabelDraft) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
}
