import { useState } from "react";
import type { FormEvent } from "react";

import { Button } from "../../atoms/Button";
import { Input } from "../../atoms/Input";
import { FormField } from "../../molecules/FormField";
import { Checkbox } from "../../ui/checkbox";
import type { NotePreset } from "../../../types/notePreset";

export interface NotePresetFormValues {
  text: string;
  active: boolean;
}

export interface NotePresetFormProps {
  initial?: NotePreset;
  submitting?: boolean;
  errorMessage?: string | null;
  onSubmit: (values: NotePresetFormValues) => void;
  onCancel: () => void;
}

export function NotePresetForm({ initial, submitting, errorMessage, onSubmit, onCancel }: NotePresetFormProps) {
  const [text, setText] = useState(initial?.text ?? "");
  const [active, setActive] = useState(initial?.active ?? true);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    onSubmit({ text, active });
  }

  return (
    <form className="form" onSubmit={handleSubmit}>
      <FormField label="Text" htmlFor="note-preset-text">
        <Input
          id="note-preset-text"
          value={text}
          maxLength={100}
          onChange={(e) => setText(e.target.value)}
          placeholder="z.B. Name:"
          required
          autoFocus
        />
      </FormField>
      <p className="muted">Steht an der Kasse zur Auswahl vor dem Freitext, z.B. «Name:» und dahinter «Lena».</p>

      {initial && (
        <div className="form-field form-field-row">
          <Checkbox id="note-preset-active" checked={active} onCheckedChange={setActive} />
          <label htmlFor="note-preset-active">Aktiv</label>
        </div>
      )}

      {errorMessage && <p className="field-error">{errorMessage}</p>}

      <div className="form-actions">
        <Button type="submit" disabled={submitting}>
          {initial ? "Speichern" : "Anlegen"}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          Abbrechen
        </Button>
      </div>
    </form>
  );
}
