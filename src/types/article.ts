export interface ArticleComponentDetail {
  componentArticleId: number;
  code: string;
  name: string;
  internalNumber: string | null;
  priceCents: number;
}

/** One option of a variant, e.g. Farbe = Rot: a value of an option group ("Variantengruppe"). */
export interface ArticleOption {
  optionGroupId: number;
  optionGroupName: string;
  optionValueId: number;
  value: string;
}

export interface Article {
  id: number;
  code: string;
  name: string;
  productGroupId: number;
  productSubgroupId: number;
  /** Shown as "Interne Nr." */
  internalNumber: string | null;
  description: string | null;
  /** Only finishings can be attached to other articles as components. */
  isFinishing: boolean;
  priceCents: number;
  stock: number;
  active: boolean;
  discontinued: boolean;
  /** Place among the favorites at the checkout (from 0); null if it isn't one. */
  favoritePosition: number | null;
  createdAt: string;
  updatedAt: string;
  components: ArticleComponentDetail[];
  /** Base price plus components, before the promotion. */
  totalPriceCents: number;
  /** Promotion in percent (0 = none). */
  discountPercent: number;
  /** What is charged: totalPriceCents after the promotion, rounded to 5 Rappen. */
  salePriceCents: number;
  /** Shared by all variants of one product; null for a stand-alone article. */
  variantGroupId: number | null;
  /** The group's name without options; `name` is this plus the option values. */
  variantBaseName: string | null;
  /** Number of the product's "Stammartikel": its base article without options, or else its first article. */
  variantOriginCode: string | null;
  /** In display order; empty for a stand-alone article and for a product's base article. */
  options: ArticleOption[];
  /** Whether the product's base article can be ordered; false for an article on its own. */
  baseOrderable: boolean;
  /** The values the product's base article can be ordered in, by option group and in its order. */
  baseOfferedOptions: ArticleOption[];
}

export interface NewArticleComponentLink {
  componentArticleId: number;
  priceOverrideCents: number | null;
}

export interface NewArticle {
  name: string;
  productGroupId: number;
  productSubgroupId: number;
  internalNumber: string | null;
  description: string | null;
  isFinishing: boolean;
  priceCents: number;
  stock: number;
  discontinued: boolean;
  discountPercent: number;
  componentLinks: NewArticleComponentLink[];
}

export interface UpdateArticle {
  id: number;
  /** For an article of a product (variant or base article) the base name shared by all of them. */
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
  /** Option values in display order, at most one per option group; none makes a variant the base article. */
  optionValueIds: number[];
  /** Takes the article out of its product; it keeps no options. */
  leaveVariantGroup: boolean;
  /** For a base article: whether it can be ordered, and in which values of the product's option groups. */
  baseOrderable: boolean;
  baseOfferedValueIds: number[];
  /** For a base article: variants of its product taken off (inactive, kept for the history) or taken up again. */
  variantStates: { articleId: number; active: boolean }[];
  /**
   * For a base article: the product's option groups in their new order (none: unchanged); a group new to
   * the product comes with the value all its variants get.
   */
  productOptionGroups: { optionGroupId: number; valueId: number | null }[];
}

export interface NewArticleVariant {
  /** One value per option group of the product, in its order; none is the product's base article. */
  optionValueIds: number[];
  internalNumber: string | null;
  priceCents: number;
  stock: number;
}

/** Further variants of an article; everything else is copied from the source. */
export interface NewArticleVariants {
  sourceArticleId: number;
  baseName: string;
  /** The source's own values as they stay; none makes it (or keeps it) the base article. */
  sourceOptionValueIds: number[];
  variants: NewArticleVariant[];
}
