/** A text to pick for the extra information on an article at the checkout. */
export interface NotePreset {
  id: number;
  text: string;
  active: boolean;
}

export interface NewNotePreset {
  text: string;
}

export interface UpdateNotePreset {
  id: number;
  text: string;
  active: boolean;
}
