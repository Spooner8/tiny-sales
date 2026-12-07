import { useState } from "react";
import type { FormEvent } from "react";

import { Button } from "../../atoms/Button";
import { Input } from "../../atoms/Input";
import { Checkbox } from "../../ui/checkbox";
import { FormField } from "../../molecules/FormField";
import { Select } from "../../atoms/Select";
import { formatArticleReference } from "../../../lib/articleCode";
import {
  combinations,
  fitsStructure,
  moveItem,
  optionGroupChoices,
  optionValuesKey,
  structureVariant,
  variantName,
} from "../../../lib/articleVariant";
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

/** A Variantengruppe and the values ticked for the new variants. */
interface Trait {
  optionGroupId: number | null;
  valueIds: number[];
}

/** What was typed on one generated row; rows without changes use the defaults. */
interface RowDraft {
  include: boolean;
  internalNumber: string;
  price: string;
  stock: string;
}

/** Key of the row for a new base article, which has no options. */
const BASE_ROW = "base";

export function ArticleVariantForm({
  source,
  articles,
  optionGroups,
  submitting,
  errorMessage,
  onSubmit,
  onCancel,
}: ArticleVariantFormProps) {
  const grouped = source.variantGroupId !== null;
  const siblings = grouped ? articles.filter((a) => a.variantGroupId === source.variantGroupId && a.id !== source.id) : [];
  // The product's option groups, if it has variants already: name, groups
  // and their order are then changed in the article and apply to all.
  const structureArticle = source.options.length > 0 ? source : structureVariant(siblings);
  const structure = structureArticle?.options ?? null;
  const fixed = grouped && structure !== null;
  // The product's variants by combination, to show which exist already.
  const existing = new Map(
    [source, ...siblings]
      .filter((a) => a.options.length > 0 && fitsStructure(a, structureArticle))
      .map((a) => [optionValuesKey(a.options.map((o) => o.optionValueId)), a]),
  );
  const existingValueIds = new Set([...existing.values()].flatMap((a) => a.options.map((o) => o.optionValueId)));
  const [baseName, setBaseName] = useState(source.variantBaseName ?? source.name);
  // The values of the existing variants are ticked: their combinations show
  // as existing, and ticking another value adds its combinations.
  const [traits, setTraits] = useState<Trait[]>(() =>
    structure
      ? structure.map((o) => ({
          optionGroupId: o.optionGroupId,
          valueIds: (optionGroups.find((g) => g.id === o.optionGroupId)?.values ?? [])
            .filter((v) => existingValueIds.has(v.id))
            .map((v) => v.id),
        }))
      : [{ optionGroupId: null, valueIds: [] }],
  );
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [error, setError] = useState<string | null>(null);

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

  function toggleValue(index: number, valueId: number, checked: boolean) {
    const trait = traits[index];
    setTrait(index, { valueIds: checked ? [...trait.valueIds, valueId] : trait.valueIds.filter((id) => id !== valueId) });
  }

  function setDraft(key: string, change: Partial<RowDraft>) {
    setDrafts((prev) => ({ ...prev, [key]: { ...(prev[key] ?? defaultDraft), ...change } }));
    setError(null);
  }

  // A stand-alone source becomes the base article; a product without one
  // can get one here.
  const offerBase = grouped && [source, ...siblings].every((a) => a.options.length > 0);
  const taken = new Set([source, ...siblings].map((a) => optionValuesKey(a.options.map((o) => o.optionValueId))));
  if (!grouped) taken.add(optionValuesKey([]));

  const traitsComplete = traits.every((t) => t.optionGroupId !== null && t.valueIds.length > 0);
  // Per group the ticked values, in the group's order.
  const valueLists: OptionValue[][] = traitsComplete
    ? traits.map((trait) => (groupOf(trait)?.values ?? []).filter((v) => trait.valueIds.includes(v.id)))
    : [];
  const allCombinations = traitsComplete ? combinations(valueLists) : [];
  const combinationRows = allCombinations.map((values) => ({ key: optionValuesKey(values.map((v) => v.id)), values }));
  const variantRows = combinationRows.filter(({ key }) => !taken.has(key));
  const existingRows = combinationRows.filter(({ key }) => existing.has(key));
  const rows = [...(offerBase ? [{ key: BASE_ROW, values: [] as OptionValue[] }] : []), ...variantRows].map((row) => ({
    ...row,
    draft: drafts[row.key] ?? defaultDraft,
  }));
  const included = rows.filter((row) => row.draft.include);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!baseName.trim()) return setError("Name ist ein Pflichtfeld");
    if (included.length === 0) return setError("Keine neuen Varianten ausgewählt");

    const variants: NewArticleVariants["variants"] = [];
    for (const row of included) {
      const name = variantName(baseName, row.values.map((v) => v.value));
      const priceCents = parseRequiredChf(row.draft.price);
      if (priceCents === null) return setError(`Ungültiger Preis bei «${name}», z.B. 12.50`);
      const stock = row.key === BASE_ROW || row.draft.stock.trim() === "" ? 0 : Number(row.draft.stock);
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
      sourceOptionValueIds: source.options.map((o) => o.optionValueId),
      variants,
    });
  }

  return (
    <form className="form" onSubmit={handleSubmit} noValidate>
      <p className="muted">
        Die neuen Varianten übernehmen Warengruppe, Beschrieb, Veredelungen und Rabatt von{" "}
        <strong>{source.name}</strong> ({formatArticleReference(source)}) und erhalten je eine eigene Art-Nr.
        {!grouped &&
          " Dieser Artikel bleibt ohne Optionen und wird der Basisartikel des Produkts, z.B. für Spezialanfertigungen im Auftrag."}
        {!grouped &&
          source.stock > 0 &&
          ` Ein Basisartikel hat keinen Bestand: Sein Bestand von ${source.stock} wird auf 0 gesetzt, bei Bedarf bei den Varianten erfassen.`}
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
          {fixed
            ? "Die Werte der bestehenden Varianten sind angekreuzt. Weitere Werte ankreuzen: Jede neue Kombination wird eine Variante, bestehende stehen grau in der Liste. Variantengruppen, ihre Reihenfolge und der Name gelten für alle Varianten."
            : "Zum Beispiel Farbe oder Grösse wählen und die Werte der Varianten ankreuzen; jede Kombination wird eine Variante. Variantengruppen und ihre Werte werden unter «Variantengruppen» erfasst."}
        </p>
        {optionGroups.length === 0 && (
          <p className="field-error">Noch keine Variantengruppen erfasst. Zuerst unter «Variantengruppen» anlegen.</p>
        )}
        <div className="variant-traits">
          {traits.map((trait, index) => {
            const group = groupOf(trait);
            const values = group?.values ?? [];
            return (
              <div key={index} className="variant-trait">
                <div className="variant-trait-head">
                  <Select
                    aria-label="Variantengruppe"
                    value={trait.optionGroupId === null ? "" : String(trait.optionGroupId)}
                    onValueChange={(value) => setTrait(index, { optionGroupId: Number(value), valueIds: [] })}
                    options={optionGroupChoices(
                      optionGroups,
                      trait.optionGroupId,
                      traits.map((t) => t.optionGroupId),
                    )}
                    placeholder="Variantengruppe wählen"
                    disabled={fixed}
                  />
                  {!fixed && traits.length > 1 && (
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
                  {!fixed && (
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
                {group && (
                  <div className="variant-trait-values">
                    <span className="muted">Werte:</span>
                    {values.map((value) => (
                      <label key={value.id} className="variant-trait-value">
                        <Checkbox
                          checked={trait.valueIds.includes(value.id)}
                          onCheckedChange={(checked) => toggleValue(index, value.id, checked)}
                        />
                        {value.value}
                        {existingValueIds.has(value.id) && <span className="muted">(vorhanden)</span>}
                      </label>
                    ))}
                    {values.length > 1 && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          setTrait(index, {
                            valueIds: trait.valueIds.length === values.length ? [] : values.map((v) => v.id),
                          })
                        }
                      >
                        {trait.valueIds.length === values.length ? "Keine" : "Alle"}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {!fixed && (
          <div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setTraits((prev) => [...prev, { optionGroupId: null, valueIds: [] }])}
            >
              Variantengruppe hinzufügen
            </Button>
          </div>
        )}
      </div>

      <div className="form-field">
        <span className="field-label">Neue Artikel ({included.length})</span>
        {rows.length === 0 && (
          <p className="muted">
            {traitsComplete
              ? "Keine neuen Kombinationen. Weitere Werte ankreuzen."
              : "Bei jeder Variantengruppe mindestens einen Wert ankreuzen."}
          </p>
        )}
        {rows.length + existingRows.length > 0 && (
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
                  <td>
                    {variantName(baseName, values.map((v) => v.value))}
                    {key === BASE_ROW && <span className="muted"> · Basisartikel ohne Optionen</span>}
                  </td>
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
                      value={key === BASE_ROW ? "0" : draft.stock}
                      onChange={(e) => setDraft(key, { stock: e.target.value })}
                      // The base article never has stock.
                      disabled={!draft.include || key === BASE_ROW}
                      className="variant-rows-number"
                    />
                  </td>
                </tr>
              ))}
              {existingRows.map(({ key, values }) => {
                const article = existing.get(key) as Article;
                return (
                  <tr key={key} className="variant-row-existing">
                    <td />
                    <td>{variantName(baseName, values.map((v) => v.value))}</td>
                    <td colSpan={3} className="muted">
                      {article.active ? "vorhanden" : "vorhanden, gestrichen"} · {formatArticleReference(article)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {offerBase && (
          <p className="muted">
            Das Produkt hat noch keinen Basisartikel ohne Optionen. Er dient z.B. in Aufträgen für Spezialanfertigungen;
            wer ihn nicht braucht, entfernt das Häkchen.
          </p>
        )}
        {existingRows.length > 0 && (
          <p className="muted">
            Grau: bestehende Varianten, sie werden nicht nochmals angelegt. Eine gestrichene Variante wird im
            Basisartikel wieder aufgenommen.
          </p>
        )}
      </div>

      {(error ?? errorMessage) && <p className="field-error">{error ?? errorMessage}</p>}

      <div className="form-actions">
        <Button type="submit" disabled={submitting || included.length === 0}>
          {included.length === 1 ? "1 Artikel anlegen" : `${included.length} Artikel anlegen`}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          Abbrechen
        </Button>
      </div>
    </form>
  );
}
