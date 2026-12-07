import { useState } from "react";
import type { FormEvent } from "react";

import { Button } from "../../atoms/Button";
import { Checkbox } from "../../ui/checkbox";
import { Input } from "../../atoms/Input";
import { Select } from "../../atoms/Select";
import { Textarea } from "../../atoms/Textarea";
import { FormField } from "../../molecules/FormField";
import { formatArticleReference, matchesArticleSearch } from "../../../lib/articleCode";
import {
  fitsStructure,
  moveItem,
  optionGroupChoices,
  optionValuesKey,
  structureVariant,
  variantName,
} from "../../../lib/articleVariant";
import { formatChf } from "../../../lib/money/change";
import { centsToChfString, chfStringToCents, parseRequiredChf } from "../../../lib/money/chfInput";
import { formatPercent, roundTo5Rappen } from "../../../lib/money/discount";
import { parseNumericInput } from "../../../lib/utils";
import type { Article, NewArticleComponentLink } from "../../../types/article";
import type { OptionGroup } from "../../../types/optionGroup";
import type { ProductGroup } from "../../../types/productGroup";
import type { ProductSubgroup } from "../../../types/productSubgroup";

export interface ArticleFormValues {
  /** For a variant the name without options, shared by all variants. */
  name: string;
  productGroupId: number;
  productSubgroupId: number;
  internalNumber: string | null;
  description: string | null;
  isFinishing: boolean;
  priceCents: number;
  stock: number;
  active: boolean;
  discontinued: boolean;
  discountPercent: number;
  componentLinks: NewArticleComponentLink[];
  optionValueIds: number[];
  leaveVariantGroup: boolean;
  /** For a base article: whether it can be ordered, in which values, and variants taken off or up again. */
  baseOrderable: boolean;
  baseOfferedValueIds: number[];
  variantStates: { articleId: number; active: boolean }[];
  /** For a base article: the product's option groups in their new order; a new one with the value its variants get. */
  productOptionGroups: { optionGroupId: number; valueId: number | null }[];
}

export interface ArticleFormProps {
  initial?: Article;
  productGroups: ProductGroup[];
  productSubgroups: ProductSubgroup[];
  articles: Article[];
  /** All of them: an article keeps a value of a deactivated group. */
  optionGroups: OptionGroup[];
  submitting?: boolean;
  errorMessage?: string | null;
  onSubmit: (values: ArticleFormValues) => void;
  onCancel: () => void;
}

/** Optional promotion: empty means none; null if not a number from 0 to 100. */
function parseDiscountPercent(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  if (!/^\d+([.,]\d{1,2})?$/.test(trimmed)) return null;
  const percent = Number.parseFloat(trimmed.replace(",", "."));
  return percent <= 100 ? percent : null;
}

/** An option as picked: a group, then one of its values. */
interface OptionRow {
  optionGroupId: number | null;
  optionValueId: number | null;
}

type RequiredField = "name" | "productGroup" | "productSubgroup" | "price" | "discount" | "options" | "offer";

export function ArticleForm({
  initial,
  productGroups,
  productSubgroups,
  articles,
  optionGroups,
  submitting,
  errorMessage,
  onSubmit,
  onCancel,
}: ArticleFormProps) {
  const inProduct = initial?.variantGroupId != null;
  const [leaveVariantGroup, setLeaveVariantGroup] = useState(false);
  // An article of a product (a variant or its base article) edits the
  // product's name without options.
  const isVariant = inProduct && !leaveVariantGroup;
  const [name, setName] = useState((inProduct ? initial?.variantBaseName : initial?.name) ?? "");
  const [options, setOptions] = useState<OptionRow[]>(
    () => initial?.options.map((o) => ({ optionGroupId: o.optionGroupId, optionValueId: o.optionValueId })) ?? [],
  );
  const [productGroupId, setProductGroupId] = useState<number | null>(initial?.productGroupId ?? null);
  const [productSubgroupId, setProductSubgroupId] = useState<number | null>(
    initial?.productSubgroupId ?? null,
  );
  const [errors, setErrors] = useState<Partial<Record<RequiredField, string>>>({});

  const subgroupsOfGroup = productSubgroups.filter((s) => s.productGroupId === productGroupId);

  function clearError(field: RequiredField) {
    setErrors((prev) => ({ ...prev, [field]: undefined }));
  }

  function setOption(index: number, row: OptionRow) {
    setOptions((prev) => prev.map((o, i) => (i === index ? row : o)));
    clearError("options");
  }

  const valueText = (row: OptionRow) =>
    optionGroups.flatMap((g) => g.values).find((v) => v.id === row.optionValueId)?.value ?? "…";

  const siblings = inProduct
    ? articles.filter((a) => a.variantGroupId === initial?.variantGroupId && a.id !== initial?.id)
    : [];

  // The base article defines the product: it stays without options and in
  // the product, is offered in values of the product's option groups (which
  // its variants define) and takes variants off.
  const isBase = inProduct && initial?.options.length === 0;
  const structure = structureVariant(siblings);
  const productOptionGroups = (structure?.options ?? []).map((o) => ({
    optionGroupId: o.optionGroupId,
    name: o.optionGroupName,
  }));
  const variantValueIds = new Set(siblings.flatMap((a) => a.options.map((o) => o.optionValueId)));

  // The product's option groups as the base article orders them; new ones
  // come with the value every existing variant gets.
  const [groupRows, setGroupRows] = useState<{ optionGroupId: number | null; valueId: number | null; isNew: boolean }[]>(
    () => productOptionGroups.map((g) => ({ optionGroupId: g.optionGroupId, valueId: null, isNew: false })),
  );
  const groupsChanged =
    groupRows.some((r) => r.isNew) ||
    groupRows.map((r) => r.optionGroupId).join() !== productOptionGroups.map((g) => g.optionGroupId).join();

  function setGroupRow(index: number, change: Partial<{ optionGroupId: number | null; valueId: number | null }>) {
    setGroupRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...change } : r)));
    clearError("options");
  }

  function moveGroupRow(index: number, by: number) {
    setGroupRows((prev) => moveItem(prev, index, by));
    clearError("options");
  }

  /** A value to show the order with: the structure variant's, or the one picked for a new group. */
  function exampleValue(row: { optionGroupId: number | null; valueId: number | null }): string {
    const own = structure?.options.find((o) => o.optionGroupId === row.optionGroupId)?.value;
    const picked = optionGroups.flatMap((g) => g.values).find((v) => v.id === row.valueId)?.value;
    return own ?? picked ?? "…";
  }
  const [baseOrderable, setBaseOrderable] = useState(initial?.baseOrderable ?? false);
  const [offeredIds, setOfferedIds] = useState<number[]>(
    () => initial?.baseOfferedOptions.map((o) => o.optionValueId) ?? [],
  );
  const valuesOf = (optionGroupId: number) => optionGroups.find((g) => g.id === optionGroupId)?.values ?? [];

  function setOffered(ids: number[], add: boolean) {
    setOfferedIds((prev) => (add ? [...new Set([...prev, ...ids])] : prev.filter((id) => !ids.includes(id))));
    clearError("offer");
  }

  // Variants taken off or up again, saved with the base article.
  const [siblingActive, setSiblingActiveState] = useState<Record<number, boolean>>({});
  const [retiring, setRetiring] = useState<number | null>(null);
  const isSiblingActive = (sibling: Article) => siblingActive[sibling.id] ?? sibling.active;

  function setSiblingActive(sibling: Article, active: boolean) {
    setSiblingActiveState((prev) => ({ ...prev, [sibling.id]: active }));
  }

  /** Takes a variant off; its combination stays orderable through the base article if wanted. */
  function retire(sibling: Article, keepOnOrder: boolean) {
    setSiblingActive(sibling, false);
    setRetiring(null);
    if (keepOnOrder) {
      setBaseOrderable(true);
      setOffered(
        sibling.options.map((o) => o.optionValueId),
        true,
      );
    }
  }

  /** Whether a taken-off variant's combination can still be ordered through the base article. */
  const orderableAs = (sibling: Article) =>
    baseOrderable && sibling.options.every((o) => offeredIds.includes(o.optionValueId));

  /** Why the base article's offer can't be saved, or undefined. */
  function offerError(): string | undefined {
    if (!isBase || !baseOrderable) return undefined;
    const missing = productOptionGroups.find((g) => !valuesOf(g.optionGroupId).some((v) => offeredIds.includes(v.id)));
    return missing ? `Bestellbar: bei «${missing.name}» mindestens einen Wert anbieten` : undefined;
  }

  /** Why the options can't be saved, or undefined. */
  function optionsError(): string | undefined {
    if (isBase) {
      return groupRows.some((r) => r.isNew && (r.optionGroupId === null || r.valueId === null))
        ? "Bei einer neuen Variantengruppe die Gruppe und den Wert für die bestehenden Varianten wählen"
        : undefined;
    }
    if (!isVariant) return undefined;
    if (options.some((o) => o.optionValueId === null)) return "Bei jeder Variantengruppe einen Wert wählen";
    const key = optionValuesKey(options.map((o) => o.optionValueId as number));
    const twin = siblings.find((a) => optionValuesKey(a.options.map((o) => o.optionValueId)) === key);
    if (!twin) return undefined;
    if (twin.options.length === 0) return `${twin.name} (${twin.code}) ist bereits der Basisartikel ohne Optionen`;
    return twin.active
      ? `Diese Kombination gibt es schon: ${twin.name} (${twin.code})`
      : `Diese Kombination gibt es schon: ${twin.name} (${twin.code}), gestrichen. Sie wird im Basisartikel wieder aufgenommen.`;
  }

  // Shown while picking, so a variant isn't changed into another existing one.
  const variantConflict = isVariant && !isBase ? optionsError() : undefined;

  function changeProductGroup(id: number) {
    setProductGroupId(id);
    setProductSubgroupId(null);
    clearError("productGroup");
  }
  const [internalNumber, setInternalNumber] = useState(initial?.internalNumber ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [isFinishing, setIsFinishing] = useState(initial?.isFinishing ?? false);
  const [price, setPrice] = useState(initial ? centsToChfString(initial.priceCents) : "");
  const [stock, setStock] = useState(initial?.stock ?? 0);
  const [active, setActive] = useState(initial?.active ?? true);
  const [discontinued, setDiscontinued] = useState(initial?.discontinued ?? false);
  const [discount, setDiscount] = useState(initial?.discountPercent ? String(initial.discountPercent) : "");

  const [componentPrices, setComponentPrices] = useState<Record<number, string>>(() => {
    const initialMap: Record<number, string> = {};
    for (const c of initial?.components ?? []) {
      initialMap[c.componentArticleId] = centsToChfString(c.priceCents);
    }
    return initialMap;
  });
  const [componentQuery, setComponentQuery] = useState("");

  const otherArticles = articles.filter((a) => a.id !== initial?.id);
  // Only articles marked as a finishing can be attached.
  const selectableArticles = otherArticles.filter((a) => a.isFinishing);

  function addComponent(article: Article) {
    setComponentPrices((prev) => ({ ...prev, [article.id]: centsToChfString(article.totalPriceCents) }));
    setComponentQuery("");
  }

  function removeComponent(articleId: number) {
    setComponentPrices((prev) => {
      const next = { ...prev };
      delete next[articleId];
      return next;
    });
  }

  function setComponentPrice(articleId: number, value: string) {
    setComponentPrices((prev) => ({ ...prev, [articleId]: value }));
  }

  const selectedComponents = Object.keys(componentPrices)
    .map((id) => otherArticles.find((a) => a.id === Number(id)))
    .filter((a): a is Article => a !== undefined);

  const componentMatches =
    componentQuery.trim().length > 0
      ? selectableArticles
          .filter((a) => !(a.id in componentPrices) && matchesArticleSearch(a, componentQuery))
          .slice(0, 6)
      : [];

  const basePriceCents = chfStringToCents(price);
  const componentsTotalCents = Object.values(componentPrices).reduce(
    (sum, v) => sum + chfStringToCents(v),
    0,
  );
  const totalPriceCents = basePriceCents + componentsTotalCents;
  const discountPercent = parseDiscountPercent(discount);
  const salePriceCents =
    discountPercent && discountPercent > 0
      ? roundTo5Rappen((totalPriceCents * (100 - discountPercent)) / 100)
      : totalPriceCents;

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const priceCents = parseRequiredChf(price);
    const nextErrors: Partial<Record<RequiredField, string>> = {};
    if (!name.trim()) nextErrors.name = "Name ist ein Pflichtfeld";
    if (productGroupId === null) nextErrors.productGroup = "Warengruppe ist ein Pflichtfeld";
    if (productSubgroupId === null) nextErrors.productSubgroup = "Warenuntergruppe ist ein Pflichtfeld";
    if (!price.trim()) nextErrors.price = "Preis ist ein Pflichtfeld";
    else if (priceCents === null) nextErrors.price = "Ungültiger Preis, z.B. 12.50";
    if (discountPercent === null) nextErrors.discount = "Rabatt muss eine Zahl zwischen 0 und 100 sein";
    nextErrors.options = optionsError();
    nextErrors.offer = offerError();
    setErrors(nextErrors);
    if (
      productGroupId === null ||
      productSubgroupId === null ||
      priceCents === null ||
      discountPercent === null ||
      nextErrors.name ||
      nextErrors.options ||
      nextErrors.offer
    ) {
      return;
    }

    const componentLinks: NewArticleComponentLink[] = Object.entries(componentPrices).map(
      ([componentArticleId, priceStr]) => ({
        componentArticleId: Number(componentArticleId),
        priceOverrideCents: chfStringToCents(priceStr),
      }),
    );
    onSubmit({
      name,
      productGroupId,
      productSubgroupId,
      internalNumber: internalNumber.trim() ? internalNumber.trim() : null,
      description: description.trim() ? description.trim() : null,
      isFinishing,
      priceCents,
      stock: isBase ? 0 : stock,
      active,
      discontinued,
      discountPercent,
      componentLinks,
      optionValueIds: isVariant && !isBase ? options.map((o) => o.optionValueId as number) : [],
      leaveVariantGroup,
      baseOrderable: isBase && baseOrderable,
      // Only values of the product's option groups, in case one was removed since.
      baseOfferedValueIds: isBase
        ? offeredIds.filter((id) => productOptionGroups.some((g) => valuesOf(g.optionGroupId).some((v) => v.id === id)))
        : [],
      productOptionGroups:
        isBase && groupsChanged
          ? groupRows.map((r) => ({ optionGroupId: r.optionGroupId as number, valueId: r.isNew ? r.valueId : null }))
          : [],
      variantStates: isBase
        ? siblings
            .filter((sibling) => isSiblingActive(sibling) !== sibling.active)
            .map((sibling) => ({ articleId: sibling.id, active: isSiblingActive(sibling) }))
        : [],
    });
  }

  return (
    <form className="form" onSubmit={handleSubmit} noValidate>
      <div className="form-grid">
        <FormField label={isVariant ? "Name ohne Optionen *" : "Name *"} htmlFor="article-name" error={errors.name}>
          <Input
            id="article-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              clearError("name");
            }}
            autoFocus
          />
        </FormField>

        <FormField label="Interne Nr. (optional)" htmlFor="article-internal-number">
          <Input
            id="article-internal-number"
            value={internalNumber}
            onChange={(e) => setInternalNumber(e.target.value)}
            placeholder="z.B. STR-001"
          />
        </FormField>

        <FormField label="Warengruppe *" htmlFor="article-product-group" error={errors.productGroup}>
          <Select
            id="article-product-group"
            value={productGroupId === null ? "" : String(productGroupId)}
            onValueChange={(value) => changeProductGroup(Number(value))}
            options={productGroups.map((g) => ({ value: String(g.id), label: g.name }))}
            placeholder="Warengruppe wählen"
          />
        </FormField>

        <FormField label="Warenuntergruppe *" htmlFor="article-product-subgroup" error={errors.productSubgroup}>
          <Select
            id="article-product-subgroup"
            value={productSubgroupId === null ? "" : String(productSubgroupId)}
            onValueChange={(value) => {
              setProductSubgroupId(Number(value));
              clearError("productSubgroup");
            }}
            options={subgroupsOfGroup.map((s) => ({ value: String(s.id), label: s.name }))}
            placeholder={
              productGroupId === null
                ? "Zuerst Warengruppe wählen"
                : subgroupsOfGroup.length === 0
                  ? "Keine Warenuntergruppen vorhanden"
                  : "Warenuntergruppe wählen"
            }
            disabled={subgroupsOfGroup.length === 0}
          />
        </FormField>

        <div className="form-grid-full">
          <FormField label="Beschrieb (optional)" htmlFor="article-description">
            <Textarea
              id="article-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={4}
            />
          </FormField>
        </div>

        <FormField label="Preis (CHF) *" htmlFor="article-price" error={errors.price}>
          <Input
            id="article-price"
            type="text"
            inputMode="decimal"
            value={price}
            onChange={(e) => {
              setPrice(e.target.value);
              clearError("price");
            }}
            placeholder="0.00"
          />
        </FormField>

        <FormField label="Aktions-Rabatt in % (optional)" htmlFor="article-discount" error={errors.discount}>
          <Input
            id="article-discount"
            type="text"
            inputMode="decimal"
            value={discount}
            onChange={(e) => {
              setDiscount(e.target.value);
              clearError("discount");
            }}
            placeholder="z.B. 20"
          />
        </FormField>

        {/* The base article is a placeholder for what is ordered: never any stock. */}
        <FormField label={isBase ? "Bestand (Basisartikel: immer 0)" : "Bestand"} htmlFor="article-stock">
          <Input
            id="article-stock"
            type="text"
            inputMode="numeric"
            value={isBase ? 0 : stock}
            onChange={(e) => setStock(parseNumericInput(e.target.value, stock))}
            disabled={isBase}
          />
        </FormField>

        {/* Flags next to the stock, lined up with its input below the label. */}
        <div className="form-grid-checkboxes">
          <div className="form-field form-field-row">
            <Checkbox id="article-discontinued" checked={discontinued} onCheckedChange={setDiscontinued} />
            <label htmlFor="article-discontinued">Auslaufend</label>
          </div>
          <div className="form-field form-field-row">
            <Checkbox id="article-is-finishing" checked={isFinishing} onCheckedChange={setIsFinishing} />
            <label htmlFor="article-is-finishing">Veredelung</label>
          </div>
          {initial && (
            <div className="form-field form-field-row">
              <Checkbox id="article-active" checked={active} onCheckedChange={setActive} />
              <label htmlFor="article-active">Aktiv</label>
            </div>
          )}
        </div>
      </div>

      {inProduct && (
        <div className="form-field">
          <span className="field-label">{isBase ? "Produkt" : "Optionen"}</span>
          {isVariant && (
            <p className="muted">
              Name auf Kasse, Beleg und Etikett: <strong>{variantName(name, options.map(valueText))}</strong>
              {isBase
                ? " · Basisartikel des Produkts"
                : initial?.variantOriginCode === initial?.code
                  ? " · Dieser Artikel ist der Stammartikel."
                  : ` · Stammartikel: ${initial?.variantOriginCode}`}
            </p>
          )}
          {isVariant && siblings.length > 0 && (
            <p className="muted">
              Ein geänderter Name{isBase ? "" : " und die Reihenfolge der Variantengruppen (↑↓)"} gelten beim
              Speichern für alle {siblings.length + 1} Artikel des Produkts.
            </p>
          )}
          {isBase && (
            <p className="muted">
              Der Basisartikel bleibt ohne Optionen und gehört fest zum Produkt: In ihm wird festgelegt, was bestellt
              werden kann und welche Varianten es noch gibt. Neue Varianten werden in der Artikelliste unter
              «Varianten» angelegt.
            </p>
          )}
          {isVariant && !isBase && (
            <>
              <p className="muted">
                Variantengruppen und ihre Reihenfolge werden im Basisartikel festgelegt; hier nur die Werte dieser
                Variante.
              </p>
              <div className="finishing-picker">
                {options.map((option, index) => {
                  const group = optionGroups.find((g) => g.id === option.optionGroupId);
                  return (
                    <div key={index} className="finishing-picker-row">
                      <span className="product-option-group-name">{group?.name ?? "…"}</span>
                      <Select
                        aria-label={group?.name ?? "Wert"}
                        value={option.optionValueId === null ? "" : String(option.optionValueId)}
                        onValueChange={(value) => setOption(index, { ...option, optionValueId: Number(value) })}
                        options={(group?.values ?? []).map((v) => ({ value: String(v.id), label: v.value }))}
                        placeholder="Wert wählen"
                        disabled={!group}
                      />
                    </div>
                  );
                })}
              </div>
              {variantConflict && <p className="field-error">{variantConflict}</p>}
            </>
          )}
          {isBase && productOptionGroups.length > 0 && (
            <div className="form-field">
              <span className="field-label">Variantengruppen</span>
              <p className="muted">
                Gelten für alle Varianten, in dieser Reihenfolge, z.B. «{variantName(name, groupRows.map(exampleValue))}».
                Eine neue Variantengruppe erhält bei allen bestehenden Varianten den gewählten Wert; neue Varianten
                werden dabei keine angelegt.
              </p>
              <div className="finishing-picker">
                {groupRows.map((row, index) => {
                  const group = optionGroups.find((g) => g.id === row.optionGroupId);
                  return (
                    <div key={index} className="finishing-picker-row">
                      {row.isNew ? (
                        <>
                          <Select
                            aria-label="Neue Variantengruppe"
                            value={row.optionGroupId === null ? "" : String(row.optionGroupId)}
                            onValueChange={(value) => setGroupRow(index, { optionGroupId: Number(value), valueId: null })}
                            options={optionGroupChoices(
                              optionGroups,
                              row.optionGroupId,
                              groupRows.map((r) => r.optionGroupId),
                            )}
                            placeholder="Variantengruppe wählen"
                          />
                          <Select
                            aria-label="Wert für die bestehenden Varianten"
                            value={row.valueId === null ? "" : String(row.valueId)}
                            onValueChange={(value) => setGroupRow(index, { valueId: Number(value) })}
                            options={(group?.values ?? []).map((v) => ({ value: String(v.id), label: v.value }))}
                            placeholder="Wert für alle Varianten"
                            disabled={!group}
                          />
                        </>
                      ) : (
                        <span className="product-option-group-name">{group?.name ?? "…"}</span>
                      )}
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        aria-label="Nach vorne"
                        onClick={() => moveGroupRow(index, -1)}
                        disabled={index === 0}
                      >
                        ↑
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        aria-label="Nach hinten"
                        onClick={() => moveGroupRow(index, 1)}
                        disabled={index === groupRows.length - 1}
                      >
                        ↓
                      </Button>
                      {row.isNew && (
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          onClick={() => setGroupRows((prev) => prev.filter((_, i) => i !== index))}
                        >
                          Entfernen
                        </Button>
                      )}
                    </div>
                  );
                })}
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setGroupRows((prev) => [...prev, { optionGroupId: null, valueId: null, isNew: true }])
                    }
                  >
                    Variantengruppe hinzufügen
                  </Button>
                </div>
              </div>
            </div>
          )}
          {!isBase && (
            <div className="form-field form-field-row">
              <Checkbox
                id="article-leave-variants"
                checked={leaveVariantGroup}
                onCheckedChange={(checked) => {
                  setLeaveVariantGroup(checked);
                  clearError("options");
                }}
              />
              <label htmlFor="article-leave-variants">
                Aus dem Produkt lösen: wird ein eigenständiger Artikel ohne Optionen mit dem Namen oben
              </label>
            </div>
          )}
          {errors.options && !variantConflict && <p className="field-error">{errors.options}</p>}

          {isBase && (
            <div className="form-field">
              <span className="field-label">Auf Bestellung (über den Basisartikel)</span>
              <div className="form-field form-field-row">
                <Checkbox
                  id="article-base-orderable"
                  checked={baseOrderable}
                  onCheckedChange={(checked) => {
                    setBaseOrderable(checked);
                    clearError("offer");
                  }}
                />
                <label htmlFor="article-base-orderable">
                  Bestellbar: Kombinationen ohne eigene Variante können im Auftrag bestellt werden
                </label>
              </div>
              {/* The values only matter for an orderable base article; unticked, they are kept but hidden. */}
              {baseOrderable && (
                <>
                  {productOptionGroups.length === 0 && (
                    <p className="muted">Das Produkt hat noch keine Varianten und damit keine Variantengruppen.</p>
                  )}
                  <div className="offer-groups">
                    {productOptionGroups.map((group) => {
                      const values = valuesOf(group.optionGroupId);
                      const ticked = values.filter((v) => offeredIds.includes(v.id)).length;
                      const all = ticked === values.length;
                      return (
                        <div key={group.optionGroupId} className="offer-group">
                          <div className="offer-group-head">
                            <span className="offer-group-title">{group.name}</span>
                            <span className="muted offer-group-count">
                              {ticked} von {values.length}
                            </span>
                            {values.length > 1 && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => setOffered(values.map((v) => v.id), !all)}
                              >
                                {all ? "Keine" : "Alle"}
                              </Button>
                            )}
                          </div>
                          <div className="offer-group-values">
                            {values.map((value) => (
                              <label key={value.id} className="offer-value">
                                <Checkbox
                                  checked={offeredIds.includes(value.id)}
                                  onCheckedChange={(checked) => setOffered([value.id], checked)}
                                />
                                <span>
                                  {value.value}
                                  {variantValueIds.has(value.id) && (
                                    <span className="offer-value-hint">mit Varianten</span>
                                  )}
                                </span>
                              </label>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
              {errors.offer && <p className="field-error">{errors.offer}</p>}
            </div>
          )}

          {siblings.length > 0 && (
            <>
              <span className="field-label">{isBase ? "Varianten" : "Weitere Artikel des Produkts"}</span>
              {isBase && (
                <p className="muted">
                  Eine Variante, die es nicht mehr gibt, wird gestrichen: Sie wird inaktiv und bleibt für die Verkäufe
                  und Statistik erhalten. Ihre Kombination kann weiterhin auf Bestellung angeboten werden.
                </p>
              )}
              <ul className="variant-siblings">
                {siblings.map((sibling) => {
                  const active = isSiblingActive(sibling);
                  return (
                    <li key={sibling.id} className="variant-sibling">
                      <div className="variant-sibling-label">
                        <span className={active ? undefined : "variant-sibling-off"}>{sibling.name}</span>
                        <span className="muted variant-sibling-meta">
                          {formatArticleReference(sibling)}
                          {sibling.options.length === 0 && " · Basisartikel"}
                          {!active &&
                            ` · gestrichen${
                              isBase
                                ? orderableAs(sibling)
                                  ? ", auf Bestellung über den Basisartikel"
                                  : ", nicht mehr erhältlich"
                                : ""
                            }`}
                        </span>
                        {isBase && sibling.options.length > 0 && !fitsStructure(sibling, structure) && (
                          <span className="field-error variant-sibling-meta">
                            Passt nicht zum Produkt: hat die Variantengruppen{" "}
                            {sibling.options.map((o) => o.optionGroupName).join(", ")} statt{" "}
                            {productOptionGroups.map((g) => g.name).join(", ")}. Im Auftrag nicht wählbar: in der
                            Variante korrigieren oder sie aus dem Produkt lösen.
                          </span>
                        )}
                      </div>
                      {isBase && sibling.options.length > 0 && retiring !== sibling.id && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => (active ? setRetiring(sibling.id) : setSiblingActive(sibling, true))}
                        >
                          {active ? "Streichen" : "Wieder aufnehmen"}
                        </Button>
                      )}
                      {retiring === sibling.id && (
                        <div className="variant-sibling-retire">
                          <span>Weiterhin auf Bestellung anbieten?</span>
                          <Button type="button" size="sm" onClick={() => retire(sibling, true)}>
                            Ja, auf Bestellung
                          </Button>
                          <Button type="button" variant="secondary" size="sm" onClick={() => retire(sibling, false)}>
                            Nein, nicht mehr anbieten
                          </Button>
                          <Button type="button" variant="secondary" size="sm" onClick={() => setRetiring(null)}>
                            Abbrechen
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}

      <div className="form-field">
        <span className="field-label">Veredelungen</span>
        <p className="muted">Als Veredelung markierte Artikel, die diesem Artikel zugeordnet werden.</p>

        {selectedComponents.length > 0 && (
          <div className="finishing-picker">
            {selectedComponents.map((component) => (
              <div key={component.id} className="finishing-picker-row">
                <span className="finishing-picker-label">
                  {component.name}
                  {component.internalNumber ? ` (${component.internalNumber})` : ""}
                </span>
                <Input
                  type="text"
                  inputMode="decimal"
                  value={componentPrices[component.id]}
                  onChange={(e) => setComponentPrice(component.id, e.target.value)}
                  className="finishing-picker-price"
                />
                <Button type="button" variant="danger" size="sm" onClick={() => removeComponent(component.id)}>
                  Entfernen
                </Button>
              </div>
            ))}
          </div>
        )}

        <Input
          value={componentQuery}
          onChange={(e) => setComponentQuery(e.target.value)}
          placeholder="Veredelung suchen und hinzufügen..."
        />
        {componentMatches.length > 0 && (
          <ul className="article-picker-results">
            {componentMatches.map((article) => (
              <li key={article.id} className="article-picker-result">
                <span>
                  {article.name} <span className="muted">({formatArticleReference(article)})</span>
                </span>
                <Button type="button" variant="secondary" size="sm" onClick={() => addComponent(article)}>
                  Hinzufügen
                </Button>
              </li>
            ))}
          </ul>
        )}
        {componentQuery.trim() && componentMatches.length === 0 && (
          <p className="muted">Keine passende Veredelung. Nur Artikel mit „Veredelung“ können zugeordnet werden.</p>
        )}
      </div>

      <p className="finishing-total-preview">
        Gesamtpreis: <strong>{formatChf(totalPriceCents)} CHF</strong>
        {componentsTotalCents > 0 && (
          <span className="muted">
            {" "}
            ({formatChf(basePriceCents)} + {formatChf(componentsTotalCents)} Veredelung)
          </span>
        )}
      </p>
      {discountPercent !== null && discountPercent > 0 && (
        <p className="finishing-total-preview">
          Aktionspreis: <strong>{formatChf(salePriceCents)} CHF</strong>{" "}
          <span className="muted">
            (statt {formatChf(totalPriceCents)} CHF, −{formatPercent(discountPercent)})
          </span>
        </p>
      )}

      {errorMessage && <p className="field-error">{errorMessage}</p>}

      <div className="form-actions">
        <Button type="submit" disabled={submitting || variantConflict !== undefined}>
          {initial ? "Speichern" : "Anlegen"}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          Abbrechen
        </Button>
      </div>
    </form>
  );
}
