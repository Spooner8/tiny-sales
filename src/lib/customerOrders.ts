import type { OrderLine } from "../components/organisms/OrderItemsTable";
import { variantName } from "./articleVariant";
import { splitNote } from "./itemNote";
import type { PickedOption } from "./articleVariant";
import {
  EMPTY_LINE_DISCOUNT,
  EMPTY_SALE_DISCOUNT,
  lineUnitPriceCents,
  parseLineDiscount,
  parseSaleDiscount,
  saleDiscountCents,
} from "./money/discount";
import type { DiscountableLine, LineDiscountDraft, SaleDiscountDraft } from "./money/discount";
import type { Article } from "../types/article";
import type { CustomerOrder, CustomerOrderItem } from "../types/customerOrder";
import type { LineDiscount, SaleDiscount } from "../types/sale";

function newLineKey(): string {
  return crypto.randomUUID();
}

function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** A stored discount as it would have been typed. */
export function lineDiscountDraft(discount: LineDiscount | null): LineDiscountDraft {
  if (!discount) return EMPTY_LINE_DISCOUNT;
  return discount.kind === "percent"
    ? { kind: "percent", input: String(discount.value) }
    : { kind: discount.kind, input: centsToInput(discount.value) };
}

export function saleDiscountDraft(discount: SaleDiscount | null): SaleDiscountDraft {
  if (!discount) return EMPTY_SALE_DISCOUNT;
  return discount.kind === "percent"
    ? { kind: "percent", input: String(discount.value), cumulative: discount.cumulative }
    : { kind: "total", input: centsToInput(discount.value), cumulative: false };
}

/** The line with a new discount draft, validated against its agreed price. */
export function withLineDiscount(line: OrderLine, draft: LineDiscountDraft): OrderLine {
  const { discount, error } = parseLineDiscount(draft, line.salePriceCents);
  return {
    ...line,
    discountDraft: draft,
    discount,
    discountError: error,
    unitPriceCents: lineUnitPriceCents(line.salePriceCents, discount),
  };
}

/** `presets`: the texts to pick from, to show a stored note as picked text plus typed note. */
export function lineFromOrderItem(item: CustomerOrderItem, presets: string[] = []): OrderLine {
  const { notePreset, note } = splitNote(item.note ?? "", presets);
  return withLineDiscount(
    {
      key: newLineKey(),
      id: item.id,
      articleId: item.articleId,
      articleCode: item.articleCode,
      articleName: item.articleName,
      articleInternalNumber: item.articleInternalNumber,
      quantity: item.quantity,
      listPriceCents: item.listPriceCents,
      salePriceCents: item.salePriceCents,
      articleDiscountPercent: item.articleDiscountPercent,
      discountDraft: EMPTY_LINE_DISCOUNT,
      discount: null,
      discountError: null,
      unitPriceCents: item.unitPriceCents,
      note,
      notePreset,
      optionValueIds: [],
    },
    lineDiscountDraft(item.discount),
  );
}

/**
 * A new line at the article's current price; saving fixes it. A base
 * article comes with the values picked for it.
 */
export function lineFromArticle(article: Article, options: PickedOption[] = []): OrderLine {
  return {
    key: newLineKey(),
    id: null,
    articleId: article.id,
    articleCode: article.code,
    articleName: variantName(article.name, options.map((o) => o.value)),
    articleInternalNumber: article.internalNumber,
    quantity: 1,
    listPriceCents: article.totalPriceCents,
    salePriceCents: article.salePriceCents,
    articleDiscountPercent: article.discountPercent,
    discountDraft: EMPTY_LINE_DISCOUNT,
    discount: null,
    discountError: null,
    unitPriceCents: article.salePriceCents,
    note: "",
    notePreset: "",
    optionValueIds: options.map((o) => o.optionValueId),
  };
}

export function toDiscountableLines(lines: OrderLine[]): DiscountableLine[] {
  return lines.map((line) => ({
    lineTotalCents: line.unitPriceCents * line.quantity,
    discounted: line.unitPriceCents < line.listPriceCents,
  }));
}

export interface OrderTotals {
  subtotalCents: number;
  discount: SaleDiscount | null;
  discountError: string | null;
  discountCents: number;
  totalCents: number;
}

export function orderTotals(lines: OrderLine[], draft: SaleDiscountDraft): OrderTotals {
  const discountable = toDiscountableLines(lines);
  const subtotalCents = discountable.reduce((sum, line) => sum + line.lineTotalCents, 0);
  const { discount, error } = parseSaleDiscount(draft, subtotalCents);
  const discountCents = saleDiscountCents(discountable, discount);
  return { subtotalCents, discount, discountError: error, discountCents, totalCents: subtotalCents - discountCents };
}

/** e.g. "12.03.2026" for a timestamp or date from the database (UTC). */
export function formatDate(value: string): string {
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value.replace(" ", "T") + "Z");
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("de-CH", { day: "2-digit", month: "2-digit", year: "numeric" });
}

/** Today in the shop's time zone, as dates are stored ("YYYY-MM-DD"). */
export function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** What keeps a billed order open, e.g. "Lieferung, Zahlung". */
export function openPointsOfOrder(order: CustomerOrder): string {
  const points = [
    order.status !== "delivered" ? "Lieferung" : null,
    order.invoiceId !== null && !order.invoicePaidOn ? "Zahlung" : null,
  ];
  return points.filter(Boolean).join(", ");
}
