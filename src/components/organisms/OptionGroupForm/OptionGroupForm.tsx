import { useState } from "react";
import type { FormEvent } from "react";

import { Button } from "../../atoms/Button";
import { Input } from "../../atoms/Input";
import { FormField } from "../../molecules/FormField";
import { Checkbox } from "../../ui/checkbox";
import { validateOptionValues } from "../../../lib/articleVariant";
import type { OptionGroup, OptionValueInput } from "../../../types/optionGroup";

export interface OptionGroupFormValues {
  name: string;
  active: boolean;
  values: OptionValueInput[];
}

export interface OptionGroupFormProps {
  initial?: OptionGroup;
  submitting?: boolean;
  errorMessage?: string | null;
  onSubmit: (values: OptionGroupFormValues) => void;
  onCancel: () => void;
}

/** A value row; `key` keeps React's rows apart while new values have no id yet. */
interface ValueRow extends OptionValueInput {
  key: number;
  articleCount: number;
}

let nextKey = 0;

export function OptionGroupForm({ initial, submitting, errorMessage, onSubmit, onCancel }: OptionGroupFormProps) {
  const [name, setName] = useState(initial?.name ?? "");
  const [active, setActive] = useState(initial?.active ?? true);
  const [rows, setRows] = useState<ValueRow[]>(() =>
    initial
      ? initial.values.map((v) => ({ key: nextKey++, id: v.id, value: v.value, articleCount: v.articleCount }))
      : [{ key: nextKey++, id: null, value: "", articleCount: 0 }],
  );
  const [error, setError] = useState<string | null>(null);

  function setValue(key: number, value: string) {
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, value } : row)));
    setError(null);
  }

  function move(index: number, by: number) {
    setRows((prev) => {
      const next = [...prev];
      const [row] = next.splice(index, 1);
      next.splice(index + by, 0, row);
      return next;
    });
  }

  function addRow() {
    setRows((prev) => [...prev, { key: nextKey++, id: null, value: "", articleCount: 0 }]);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return setError("Name ist ein Pflichtfeld");
    // An empty new row is just left over; an existing value needs its text.
    const filled = rows.filter((row) => row.id !== null || row.value.trim());
    const problem = validateOptionValues(filled.map((row) => row.value));
    if (problem) return setError(problem);
    onSubmit({
      name: name.trim(),
      active,
      values: filled.map((row) => ({ id: row.id, value: row.value.trim() })),
    });
  }

  return (
    <form className="form" onSubmit={handleSubmit} noValidate>
      <FormField label="Name *" htmlFor="option-group-name">
        <Input
          id="option-group-name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          placeholder="z.B. Grösse"
          autoFocus
        />
      </FormField>

      <div className="form-field">
        <span className="field-label">Werte *</span>
        <p className="muted">
          In der Reihenfolge, in der sie zur Auswahl stehen. Ein umbenannter Wert ändert die Namen der Artikel, die ihn
          verwenden; verwendete Werte können nicht entfernt werden.
        </p>
        <div className="finishing-picker">
          {rows.map((row, index) => (
            <div key={row.key} className="finishing-picker-row">
              <Input
                aria-label={`Wert ${index + 1}`}
                value={row.value}
                onChange={(e) => setValue(row.key, e.target.value)}
                onKeyDown={(e) => {
                  // Enter adds the next value instead of saving: quick to type a list.
                  if (e.key === "Enter" && index === rows.length - 1 && row.value.trim()) {
                    e.preventDefault();
                    addRow();
                  }
                }}
                placeholder="z.B. M"
                autoFocus={row.id === null && index > 0 && index === rows.length - 1}
              />
              <span className="muted option-value-usage">
                {row.articleCount > 0 ? `${row.articleCount} Artikel` : ""}
              </span>
              <Button type="button" variant="secondary" size="sm" onClick={() => move(index, -1)} disabled={index === 0}>
                ↑
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => move(index, 1)}
                disabled={index === rows.length - 1}
              >
                ↓
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
                disabled={row.articleCount > 0}
              >
                Entfernen
              </Button>
            </div>
          ))}
        </div>
        <div>
          <Button type="button" variant="secondary" size="sm" onClick={addRow}>
            Wert hinzufügen
          </Button>
        </div>
      </div>

      {initial && (
        <div className="form-field form-field-row">
          <Checkbox id="option-group-active" checked={active} onCheckedChange={setActive} />
          <label htmlFor="option-group-active">Aktiv</label>
        </div>
      )}

      {(error ?? errorMessage) && <p className="field-error">{error ?? errorMessage}</p>}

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
