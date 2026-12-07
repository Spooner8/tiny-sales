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
