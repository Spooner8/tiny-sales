import type { GoodsItem } from "../components/organisms/DocumentItems";
import type { Customer } from "../types/customer";
import { formatOrderNumber } from "../types/customerOrder";
import type { OrderConfirmation } from "../types/customerOrder";
import { formatReceiptNumber } from "../types/sale";
import type { SaleDeliveryNote, SaleItemDetail } from "../types/sale";

/** What a delivery note shows, of an order or a completed sale. */
export interface DeliveryNote {
  /** "Auftrag" or "Beleg-Nr.", with its number: the delivery note has none of its own. */
  reference: [label: string, number: string];
  /** The order a sale completed; null without one, or if it is the reference. */
  orderNumber: string | null;
  customer: Customer | null;
  /** The note on the whole order. */
  note: string | null;
  items: GoodsItem[];
}

/** Sold or ordered items without their prices. */
export function goodsItems(
  items: Pick<SaleItemDetail, "articleName" | "articleCode" | "articleInternalNumber" | "note" | "quantity">[],
): GoodsItem[] {
  return items.map((item) => ({
    name: item.articleName,
    code: item.articleCode,
    internalNumber: item.articleInternalNumber,
    note: item.note,
    quantity: item.quantity,
  }));
}

export function orderDeliveryNote({ order, customer }: OrderConfirmation): DeliveryNote {
  return {
    reference: ["Auftrag", formatOrderNumber(order.id)],
    orderNumber: null,
    customer,
    note: order.note,
    items: goodsItems(order.items),
  };
}

export function saleDeliveryNote({ sale, items, customer, orderNote }: SaleDeliveryNote): DeliveryNote {
  return {
    reference: ["Beleg-Nr.", formatReceiptNumber(sale.id)],
    orderNumber: sale.customerOrderId === null ? null : formatOrderNumber(sale.customerOrderId),
    customer,
    note: orderNote,
    items: goodsItems(items),
  };
}
