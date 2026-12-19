import { invokeCommand } from "./client";
import type { NewNotePreset, NotePreset, UpdateNotePreset } from "../../types/notePreset";

export const notePresetApi = {
  list: () => invokeCommand<NotePreset[]>("list_note_presets"),
  create: (input: NewNotePreset) => invokeCommand<NotePreset>("create_note_preset", { input }),
  update: (input: UpdateNotePreset) => invokeCommand<NotePreset>("update_note_preset", { input }),
  deactivate: (id: number) => invokeCommand<void>("deactivate_note_preset", { id }),
};
