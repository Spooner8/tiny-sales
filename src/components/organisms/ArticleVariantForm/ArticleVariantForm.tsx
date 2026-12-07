import { useState } from "react";
import type { FormEvent } from "react";

import { Button } from "../../atoms/Button";
import { Input } from "../../atoms/Input";
import { Checkbox } from "../../ui/checkbox";
import { FormField } from "../../molecules/FormField";
import { Select } from "../../atoms/Select";
import { formatArticleReference } from "../../../lib/articleCode";
import { combinations, moveItem, optionGroupChoices, optionValuesKey, variantName } from "../../../lib/articleVariant";
import { centsToChfString, parseRequiredChf } from "../../../lib/money/chfInput";
import type { Article, NewArticleVariants } from "../../../types/article";
import type { OptionGroup, OptionValue } from "../../../types/optionGroup";

export interface ArticleVariantFormProps {
  /** The article the new variants are copied from. */
  source: Article;
  articles: Article[];
  /** All of them: the source may use a value of a deactivated group. */
  optionGroups: OptionGroup[];
  submitting?: boolean;
  errorMessage?: string | null;
  onSubmit: (values: NewArticleVariants) => void;
  onCancel: () => void;
}

/** A Variantengruppe: the source's own value and the values to add. */
interface Trait {
  optionGroupId: number | null;
  ownValueId: number | null;
  newValueIds: number[];
}

/** What was typed on one generated row; rows without changes use the defaults. */
interface RowDraft {
  include: boolean;
  internalNumber: string;
  price: string;
  stock: string;
}

export function ArticleVariantForm({
  source,
  articles,
  optionGroups,
  submitting,
  errorMessage,
  onSubmit,
  onCancel,
}: ArticleVariantFormProps) {
  // Once an article is a variant, its name and options are changed in the
  // article itself, so the other variants keep matching.
  const grouped = source.variantGroupId !== null;
  const [baseName, setBaseName] = useState(source.variantBaseName ?? source.name);
  const [traits, setTraits] = useState<Trait[]>(() =>
    source.options.length > 0
      ? source.options.map((o) => ({ optionGroupId: o.optionGroupId, ownValueId: o.optionValueId, newValueIds: [] }))
      : [{ optionGroupId: null, ownValueId: null, newValueIds: [] }],
  );
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [error, setError] = useState<string | null>(null);

  const siblings = grouped ? articles.filter((a) => a.variantGroupId === source.variantGroupId && a.id !== source.id) : [];
  const defaultDraft: RowDraft = {
    include: true,
    internalNumber: source.internalNumber ?? "",
    price: centsToChfString(source.priceCents),
    stock: "0",
  };
  const groupOf = (trait: Trait) => optionGroups.find((g) => g.id === trait.optionGroupId);

  function setTrait(index: number, change: Partial<Trait>) {
    setTraits((prev) => prev.map((t, i) => (i === index ? { ...t, ...change } : t)));
    setError(null);
  }

  function toggleNewValue(index: number, valueId: number, checked: boolean) {
    const trait = traits[index];
    const newValueIds = checked ? [...trait.newValueIds, valueId] : trait.newValueIds.filter((id) => id !== valueId);
    setTrait(index, { newValueIds });
  }

  function setDraft(key: string, change: Partial<RowDraft>) {
    setDrafts((prev) => ({ ...prev, [key]: { ...(prev[key] ?? defaultDraft), ...change } }));
    setError(null);
  }

  const traitsComplete = traits.every((t) => t.optionGroupId !== null && t.ownValueId !== null);
  const taken = new Set([
    optionValuesKey(traits.map((t) => t.ownValueId ?? 0)),
    ...siblings.map((a) => optionValuesKey(a.options.map((o) => o.optionValueId))),
  ]);
  // Per group: its own value first, then the picked ones in the group's order.
  const valueLists: OptionValue[][] = traitsComplete
    ? traits.map((trait) => {
        const values = groupOf(trait)?.values ?? [];
        const own = values.filter((v) => v.id === trait.ownValueId);
        return [...own, ...values.filter((v) => v.id !== trait.ownValueId && trait.newValueIds.includes(v.id))];
      })
    : [];
  const allCombinations = traitsComplete ? combinations(valueLists) : [];
  const rows = allCombinations
    .map((values) => ({ key: optionValuesKey(values.map((v) => v.id)), values }))
    .filter(({ key }) => !taken.has(key))
    .map(({ key, values }) => ({ key, values, draft: drafts[key] ?? defaultDraft }));
  // Without the source itself, which is always among the combinations.
  const alreadyExisting = Math.max(0, allCombinations.length - rows.length - 1);
  const included = rows.filter((row) => row.draft.include);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!baseName.trim()) return setError("Name ist ein Pflichtfeld");
    if (!traitsComplete) return setError("Bei jeder Variantengruppe den Wert dieses Artikels wählen");
    if (included.length === 0) return setError("Keine neuen Varianten ausgewählt");

    const variants: NewArticleVariants["variants"] = [];
    for (const row of included) {
      const name = variantName(baseName, row.values.map((v) => v.value));
      const priceCents = parseRequiredChf(row.draft.price);
      if (priceCents === null) return setError(`Ungültiger Preis bei «${name}», z.B. 12.50`);
      const stock = row.draft.stock.trim() === "" ? 0 : Number(row.draft.stock);
      if (!Number.isInteger(stock) || stock < 0) return setError(`Ungültiger Bestand bei «${name}»`);
      variants.push({
        optionValueIds: row.values.map((v) => v.id),
        internalNumber: row.draft.internalNumber.trim() || null,
        priceCents,
        stock,
      });
    }
    onSubmit({
      sourceArticleId: source.id,
      baseName: baseName.trim(),
      sourceOptionValueIds: traits.map((t) => t.ownValueId as number),
      variants,
    });
  }

  return (
    <form className="form" onSubmit={handleSubmit} noValidate>
      <p className="muted">
        Die neuen Varianten übernehmen Warengruppe, Beschrieb, Veredelungen und Rabatt von{" "}
        <strong>{source.name}</strong> ({formatArticleReference(source)}) und erhalten je eine eigene Art-Nr.
      </p>

      <FormField label="Name ohne Optionen *" htmlFor="variant-base-name">
        <Input
          id="variant-base-name"
          value={baseName}
          onChange={(e) => {
            setBaseName(e.target.value);
            setError(null);
          }}
          disabled={grouped}
          placeholder="z.B. T-Shirt Marke X"
          autoFocus={!grouped}
        />
      </FormField>

      <div className="form-field">
        <span className="field-label">Variantengruppen</span>
        <p className="muted">
          {grouped
            ? "Die neuen Werte ankreuzen. Variantengruppen, ihre Reihenfolge und der Name werden im Artikel geändert und gelten dann für alle Varianten."
            : "Zum Beispiel Farbe oder Grösse, mit dem Wert dieses Artikels. Danach die neuen Werte ankreuzen. Variantengruppen und ihre Werte werden unter «Variantengruppen» erfasst."}
        </p>
        {optionGroups.length === 0 && (
          <p className="field-error">Noch keine Variantengruppen erfasst. Zuerst unter «Variantengruppen» anlegen.</p>
        )}
        <div className="variant-traits">
          {traits.map((trait, index) => {
            const group = groupOf(trait);
            const candidates = (group?.values ?? []).filter((v) => v.id !== trait.ownValueId);
            return (
              <div key={index} className="variant-trait">
                <div className="variant-trait-head">
                  <Select
                    aria-label="Variantengruppe"
                    value={trait.optionGroupId === null ? "" : String(trait.optionGroupId)}
                    onValueChange={(value) =>
                      setTrait(index, { optionGroupId: Number(value), ownValueId: null, newValueIds: [] })
                    }
                    options={optionGroupChoices(
                      optionGroups,
                      trait.optionGroupId,
                      traits.map((t) => t.optionGroupId),
                    )}
                    placeholder="Variantengruppe wählen"
                    disabled={grouped}
                  />
                  <Select
                    aria-label="Wert dieses Artikels"
                    value={trait.ownValueId === null ? "" : String(trait.ownValueId)}
                    onValueChange={(value) =>
                      setTrait(index, {
                        ownValueId: Number(value),
                        newValueIds: trait.newValueIds.filter((id) => id !== Number(value)),
                      })
                    }
                    options={(group?.values ?? []).map((v) => ({ value: String(v.id), label: v.value }))}
                    placeholder="Wert dieses Artikels"
                    disabled={grouped || !group}
                  />
                  {!grouped && traits.length > 1 && (
                    <>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        aria-label="Nach vorne"
                        onClick={() => setTraits((prev) => moveItem(prev, index, -1))}
                        disabled={index === 0}
                      >
                        ↑
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        aria-label="Nach hinten"
                        onClick={() => setTraits((prev) => moveItem(prev, index, 1))}
                        disabled={index === traits.length - 1}
                      >
                        ↓
                      </Button>
                    </>
                  )}
                  {!grouped && (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => setTraits((prev) => prev.filter((_, i) => i !== index))}
                      disabled={traits.length === 1}
                    >
                      Entfernen
                    </Button>
                  )}
                </div>
                {group && trait.ownValueId !== null && (
                  <div className="variant-trait-values">
                    <span className="muted">Neue Werte:</span>
                    {candidates.map((value) => (
                      <label key={value.id} className="variant-trait-value">
                        <Checkbox
                          checked={trait.newValueIds.includes(value.id)}
                          onCheckedChange={(checked) => toggleNewValue(index, value.id, checked)}
                        />
                        {value.value}
                      </label>
                    ))}
                    {candidates.length > 1 && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          setTrait(index, {
                            newValueIds:
                              trait.newValueIds.length === candidates.length ? [] : candidates.map((v) => v.id),
                          })
                        }
                      >
                        {trait.newValueIds.length === candidates.length ? "Keine" : "Alle"}
                      </Button>
                    )}
                    {candidates.length === 0 && <span className="muted">keine weiteren Werte in dieser Gruppe</span>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {!grouped && (
          <div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setTraits((prev) => [...prev, { optionGroupId: null, ownValueId: null, newValueIds: [] }])}
            >
              Variantengruppe hinzufügen
            </Button>
          </div>
        )}
      </div>

      <div className="form-field">
        <span className="field-label">Neue Varianten ({included.length})</span>
        {rows.length === 0 ? (
          <p className="muted">
            {traitsComplete
              ? "Noch keine neuen Kombinationen. Neue Werte bei einer Variantengruppe ankreuzen."
              : "Zuerst die Variantengruppen mit dem Wert dieses Artikels wählen."}
          </p>
        ) : (
          <table className="variant-rows">
            <thead>
              <tr>
                <th aria-label="Anlegen" />
                <th>Name</th>
                <th>Interne Nr.</th>
                <th>Preis (CHF)</th>
                <th>Bestand</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ key, values, draft }) => (
                <tr key={key} className={draft.include ? undefined : "variant-row-excluded"}>
                  <td>
                    <Checkbox
                      aria-label="Anlegen"
                      checked={draft.include}
                      onCheckedChange={(include) => setDraft(key, { include })}
                    />
                  </td>
                  <td>{variantName(baseName, values.map((v) => v.value))}</td>
                  <td>
                    <Input
                      aria-label="Interne Nr."
                      value={draft.internalNumber}
                      onChange={(e) => setDraft(key, { internalNumber: e.target.value })}
                      disabled={!draft.include}
                    />
                  </td>
                  <td>
                    <Input
                      aria-label="Preis (CHF)"
                      inputMode="decimal"
                      value={draft.price}
                      onChange={(e) => setDraft(key, { price: e.target.value })}
                      disabled={!draft.include}
                      className="variant-rows-number"
                    />
                  </td>
                  <td>
                    <Input
                      aria-label="Bestand"
                      inputMode="numeric"
                      value={draft.stock}
                      onChange={(e) => setDraft(key, { stock: e.target.value })}
                      disabled={!draft.include}
                      className="variant-rows-number"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {alreadyExisting > 0 && (
          <p className="muted">
            {alreadyExisting === 1
              ? "1 Kombination gibt es bereits, sie wird nicht nochmals angelegt."
              : `${alreadyExisting} Kombinationen gibt es bereits, sie werden nicht nochmals angelegt.`}
          </p>
        )}
      </div>

      {(error ?? errorMessage) && <p className="field-error">{error ?? errorMessage}</p>}

      <div className="form-actions">
        <Button type="submit" disabled={submitting || included.length === 0}>
          {included.length === 1 ? "1 Variante anlegen" : `${included.length} Varianten anlegen`}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          Abbrechen
        </Button>
      </div>
    </form>
  );
}
