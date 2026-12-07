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
  /** Number of the group's first article, the one the variants were made from ("Stammartikel"). */
  variantOriginCode: string | null;
  /** In display order; empty unless the article is a variant. */
  options: ArticleOption[];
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
  /** For a variant (non-empty `optionValueIds`) the base name shared by all variants. */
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
  /** Option values in display order, at most one per option group; none takes the article out of its variants. */
  optionValueIds: number[];
}

export interface NewArticleVariant {
  /** One value per source option, of the same option group and in the same order. */
  optionValueIds: number[];
  internalNumber: string | null;
  priceCents: number;
  stock: number;
}

/** Further variants of an article; everything else is copied from the source. */
export interface NewArticleVariants {
  sourceArticleId: number;
  baseName: string;
  /** The source's own values; their option groups apply to every new variant. */
  sourceOptionValueIds: number[];
  variants: NewArticleVariant[];
}
