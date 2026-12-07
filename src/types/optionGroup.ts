/** One value of an option group, e.g. M of Grösse. */
export interface OptionValue {
  id: number;
  value: string;
  /** How many articles use it; a used value can't be removed. */
  articleCount: number;
}

/** Shown as "Variantengruppe", e.g. Grösse with S, M, L, XL. */
export interface OptionGroup {
  id: number;
  name: string;
  active: boolean;
  /** In their order, e.g. S before M. */
  values: OptionValue[];
}

export interface NewOptionGroup {
  name: string;
  values: string[];
}

/** With the id of an existing value (possibly renamed), without one for a new value. */
export interface OptionValueInput {
  id: number | null;
  value: string;
}

/** The values in their new order; an existing value left out is removed. */
export interface UpdateOptionGroup {
  id: number;
  name: string;
  active: boolean;
  values: OptionValueInput[];
}
