import { useState } from "react";

import { Badge } from "../../atoms/Badge";
import { Button } from "../../atoms/Button";
import { Select } from "../../atoms/Select";
import { PriceTag } from "../../molecules/PriceTag";
import { formatArticleReference } from "../../../lib/articleCode";
import { baseOffers, matchingVariants, pickVariantValue, selectionPossible, variantName } from "../../../lib/articleVariant";
import type { PickedOption, VariantProduct, VariantSelection } from "../../../lib/articleVariant";
import type { Article } from "../../../types/article";

export interface VariantChooserProps {
  product: VariantProduct;
  /** Values picked from the start, e.g. those the search narrowed down to. */
  initialSelection: VariantSelection;
  /** Shows the stock of the variants, for information. */
  showStock: boolean;
  /** A variant, or the base article with the values picked for it. */
  onAdd: (article: Article, options?: PickedOption[]) => void;
  onClose: () => void;
}

/**
 * Picks one variant of a product by its options, one dropdown per option
 * group. A combination without a variant of its own is ordered as the base
 * article, if that is orderable in these values. Stays open to add more,
 * e.g. the same shirt in another size.
 */
export function VariantChooser({ product, initialSelection, showStock, onAdd, onClose }: VariantChooserProps) {
  const [selection, setSelection] = useState<VariantSelection>(initialSelection);
  const candidates = matchingVariants(product.variants, selection);
  const complete = product.dimensions.every((d) => selection[d.optionGroupId] !== undefined);
  const variant = complete ? (candidates[0] ?? null) : null;
  const picked: PickedOption[] = product.dimensions.flatMap((d) => {
    const value = d.values.find((v) => v.id === selection[d.optionGroupId]);
    return value ? [{ optionValueId: value.id, value: value.value }] : [];
  });
  const onOrder = complete && !variant && product.base && baseOffers(product, selection) ? product.base : null;

  /** Whether the value fits the values picked in the other dropdowns. */
  const fits = (optionGroupId: number, valueId: number) =>
    selectionPossible(product, { ...selection, [optionGroupId]: valueId });

  /** The value's label; with the other values picked, also its stock or that it is ordered. */
  function valueLabel(optionGroupId: number, value: { id: number; value: string; onOrder: boolean }): string {
    const next = { ...selection, [optionGroupId]: value.id };
    const others = product.dimensions.every((d) => next[d.optionGroupId] !== undefined);
    const match = others ? matchingVariants(product.variants, next)[0] : undefined;
    if (match) return showStock ? `${value.value} · Bestand ${match.stock}` : value.value;
    return value.onOrder || others ? `${value.value} · auf Bestellung` : value.value;
  }

  return (
    <div className="variant-chooser">
      <div className="variant-chooser-head">
        <strong>{product.baseName}</strong>
        <span className="muted">
          {product.variants.length === 1 ? "1 Variante" : `${product.variants.length} Varianten`}
          {product.base?.baseOrderable && " · weitere Werte auf Bestellung"}
        </span>
        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
          Schliessen
        </Button>
      </div>
      <div className="variant-chooser-options">
        {product.dimensions.map((dimension) => (
          <label key={dimension.optionGroupId} className="variant-chooser-option">
            <span className="field-label">{dimension.name}</span>
            <Select
              aria-label={dimension.name}
              value={selection[dimension.optionGroupId] === undefined ? "" : String(selection[dimension.optionGroupId])}
              onValueChange={(value) =>
                setSelection(pickVariantValue(product, selection, dimension.optionGroupId, Number(value)))
              }
              // Only values that exist with the ones picked in the other dropdowns.
              options={dimension.values
                .filter((v) => fits(dimension.optionGroupId, v.id))
                .map((v) => ({ value: String(v.id), label: valueLabel(dimension.optionGroupId, v) }))}
              placeholder={`${dimension.name} wählen`}
            />
          </label>
        ))}
        {Object.keys(selection).length > 0 && (
          <Button type="button" variant="secondary" size="sm" onClick={() => setSelection({})}>
            Zurücksetzen
          </Button>
        )}
      </div>

      {variant ? (
        <div className="article-picker-result">
          <span>
            {variant.name} <span className="muted">({formatArticleReference(variant)})</span>
            {variant.discontinued && (
              <>
                {" "}
                <Badge tone="warning">Auslaufend</Badge>
              </>
            )}
            {showStock && <span className="article-picker-stock muted">Bestand {variant.stock}</span>}
          </span>
          <PriceTag
            listPriceCents={variant.totalPriceCents}
            salePriceCents={variant.salePriceCents}
            discountPercent={variant.discountPercent}
          />
          <Button type="button" onClick={() => onAdd(variant)}>
            Hinzufügen
          </Button>
        </div>
      ) : onOrder ? (
        <div className="article-picker-result">
          <span>
            <Badge tone="primary">Auf Bestellung</Badge> {variantName(onOrder.name, picked.map((o) => o.value))}
            <span className="article-picker-stock muted">Keine eigene Variante: wird für diesen Auftrag bestellt</span>
          </span>
          <PriceTag
            listPriceCents={onOrder.totalPriceCents}
            salePriceCents={onOrder.salePriceCents}
            discountPercent={onOrder.discountPercent}
          />
          <Button type="button" onClick={() => onAdd(onOrder, picked)}>
            Auf Bestellung hinzufügen
          </Button>
        </div>
      ) : (
        <p className="muted">
          {complete || !selectionPossible(product, selection)
            ? "Diese Kombination gibt es nicht."
            : "Die übrigen Optionen wählen."}
        </p>
      )}
    </div>
  );
}
