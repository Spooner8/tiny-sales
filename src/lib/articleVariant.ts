import type { Article } from "../types/article";

/**
 * Name of a variant, e.g. "T-Shirt Marke X - Rot / M". Same rule as
 * `variant_name` in src-tauri/src/features/article/model.rs, which stores it.
 */
export function variantName(baseName: string, values: string[]): string {
  const base = baseName.trim();
  if (values.length === 0) return base;
  return `${base} - ${values.map((v) => v.trim()).join(" / ")}`;
}

/**
 * Identifies a variant within its group, as the backend does: its option
 * values, whatever their order, since the order is the same for all
 * variants of a product.
 */
export function optionValuesKey(optionValueIds: number[]): string {
  return [...optionValueIds].sort((a, b) => a - b).join(",");
}

/** The list with the item at `index` moved by `by` places. */
export function moveItem<T>(items: T[], index: number, by: number): T[] {
  const next = [...items];
  const [item] = next.splice(index, 1);
  next.splice(index + by, 0, item);
  return next;
}

/** Every combination taking one item from each list, in list order. */
export function combinations<T>(lists: T[][]): T[][] {
  return lists.reduce<T[][]>(
    (result, items) => result.flatMap((combination) => items.map((item) => [...combination, item])),
    [[]],
  );
}

/**
 * Why the values of an option group can't be saved, or null. Same rules as
 * `validate_values` in src-tauri/src/features/option_group/service.rs.
 */
export function validateOptionValues(values: string[]): string | null {
  const seen = new Set<string>();
  for (const raw of values) {
    const value = raw.trim();
    if (!value) return "Ein Wert ist leer";
    // The Excel file lists the values separated by commas.
    if (/[,;]/.test(value)) return `Wert «${value}» darf kein Komma oder Semikolon enthalten`;
    const key = value.toLowerCase();
    if (seen.has(key)) return `Wert «${value}» kommt mehrfach vor`;
    seen.add(key);
  }
  if (seen.size === 0) return "Eine Variantengruppe braucht mindestens einen Wert";
  return null;
}

/**
 * Option groups to pick from in a row: the active ones not picked in another
 * row, and the row's own group even if it was deactivated since.
 */
export function optionGroupChoices(
  optionGroups: { id: number; name: string; active: boolean }[],
  ownGroupId: number | null,
  pickedGroupIds: (number | null)[],
): { value: string; label: string }[] {
  return optionGroups
    .filter((g) => g.id === ownGroupId || (g.active && !pickedGroupIds.includes(g.id)))
    .map((g) => ({ value: String(g.id), label: g.name }));
}

/** True for a product's base article: an article of a product without options. */
export function isBaseArticle(article: Article): boolean {
  return article.variantGroupId !== null && article.options.length === 0;
}

/**
 * The first variant with the option groups most variants of the product
 * have; one that doesn't fit (a mistake) doesn't define the product. Same
 * rule as `structure_variant` in src-tauri/src/features/article/service.rs.
 */
export function structureVariant(articles: Article[]): Article | null {
  const variants = articles.filter((a) => a.options.length > 0);
  const signature = (a: Article) =>
    a.options
      .map((o) => o.optionGroupId)
      .sort((x, y) => x - y)
      .join(",");
  const count = (a: Article) => variants.filter((v) => signature(v) === signature(a)).length;
  const most = Math.max(0, ...variants.map(count));
  return variants.find((a) => count(a) === most) ?? null;
}

/** Whether a variant has the option groups of the product's structure variant. */
export function fitsStructure(variant: Article, structure: Article | null): boolean {
  if (!structure) return true;
  const ids = (a: Article) =>
    a.options
      .map((o) => o.optionGroupId)
      .sort((x, y) => x - y)
      .join(",");
  return ids(variant) === ids(structure);
}

/** A value picked for an ordered base article. */
export interface PickedOption {
  optionValueId: number;
  value: string;
}

/** A product with variants, for picking one of them (or its base article) by the options. */
export interface VariantProduct {
  variantGroupId: number;
  baseName: string;
  /** Its article without options, if it has one. */
  base: Article | null;
  /** Its articles with the product's option groups; one with others is left out until it is corrected. */
  variants: Article[];
  /**
   * The product's option groups in its order, each with the values its
   * variants use and those its orderable base article is offered in, in the
   * group's order. `onOrder`: only through the base article.
   */
  dimensions: { optionGroupId: number; name: string; values: { id: number; value: string; onOrder: boolean }[] }[];
}

/** The products among the articles that have variants, by variant group. */
export function variantProducts(
  articles: Article[],
  optionGroups: { id: number; values: { id: number }[] }[],
): Map<number, VariantProduct> {
  const products = new Map<number, VariantProduct>();
  for (const article of articles) {
    if (article.variantGroupId === null) continue;
    let product = products.get(article.variantGroupId);
    if (!product) {
      product = {
        variantGroupId: article.variantGroupId,
        baseName: article.variantBaseName ?? article.name,
        base: null,
        variants: [],
        dimensions: [],
      };
      products.set(article.variantGroupId, product);
    }
    if (article.options.length === 0) product.base = article;
    else product.variants.push(article);
  }
  for (const product of products.values()) {
    const structure = structureVariant(product.variants);
    product.variants = product.variants.filter((v) => fitsStructure(v, structure));
    for (const option of (structure ? [structure, ...product.variants] : []).flatMap((a) => a.options)) {
      let dimension = product.dimensions.find((d) => d.optionGroupId === option.optionGroupId);
      if (!dimension) {
        dimension = { optionGroupId: option.optionGroupId, name: option.optionGroupName, values: [] };
        product.dimensions.push(dimension);
      }
      if (!dimension.values.some((v) => v.id === option.optionValueId)) {
        dimension.values.push({ id: option.optionValueId, value: option.value, onOrder: false });
      }
    }
  }
  for (const [id, product] of products) {
    if (product.variants.length === 0) {
      products.delete(id);
      continue;
    }
    const offered = product.base?.baseOrderable ? product.base.baseOfferedOptions : [];
    for (const dimension of product.dimensions) {
      for (const option of offered.filter((o) => o.optionGroupId === dimension.optionGroupId)) {
        if (!dimension.values.some((v) => v.id === option.optionValueId)) {
          dimension.values.push({ id: option.optionValueId, value: option.value, onOrder: true });
        }
      }
      const order = optionGroups.find((g) => g.id === dimension.optionGroupId)?.values.map((v) => v.id) ?? [];
      const position = (id: number) => (order.includes(id) ? order.indexOf(id) : order.length);
      dimension.values.sort((a, b) => position(a.id) - position(b.id));
    }
  }
  return products;
}

/** Picked values per option group id. */
export type VariantSelection = Record<number, number>;

/** The variants having every picked value. */
export function matchingVariants(variants: Article[], selection: VariantSelection): Article[] {
  return variants.filter((variant) =>
    Object.entries(selection).every(([groupId, valueId]) =>
      variant.options.some((o) => o.optionGroupId === Number(groupId) && o.optionValueId === valueId),
    ),
  );
}

/** Whether the product's base article can be ordered in all picked values. */
export function baseOffers(product: VariantProduct, selection: VariantSelection): boolean {
  const base = product.base;
  if (!base?.baseOrderable) return false;
  return Object.values(selection).every((id) => base.baseOfferedOptions.some((o) => o.optionValueId === id));
}

/** Whether the picked values lead to a variant or to the orderable base article. */
export function selectionPossible(product: VariantProduct, selection: VariantSelection): boolean {
  return matchingVariants(product.variants, selection).length > 0 || baseOffers(product, selection);
}

/**
 * The selection after picking a value: other picks stay as long as they
 * still lead somewhere, e.g. picking Blau drops an XL that only exists in Rot.
 */
export function pickVariantValue(
  product: VariantProduct,
  selection: VariantSelection,
  optionGroupId: number,
  valueId: number,
): VariantSelection {
  const next: VariantSelection = { [optionGroupId]: valueId };
  for (const [groupId, picked] of Object.entries(selection)) {
    if (Number(groupId) === optionGroupId) continue;
    if (selectionPossible(product, { ...next, [groupId]: picked })) Object.assign(next, { [groupId]: picked });
  }
  return next;
}

/** The values all the given variants share, e.g. those a search narrowed down to. */
export function sharedValues(variants: Article[]): VariantSelection {
  const [first, ...rest] = variants;
  const shared: VariantSelection = {};
  for (const option of first?.options ?? []) {
    if (rest.every((v) => v.options.some((o) => o.optionValueId === option.optionValueId))) {
      shared[option.optionGroupId] = option.optionValueId;
    }
  }
  return shared;
}
