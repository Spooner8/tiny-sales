import type { GoodsItem } from "../components/organisms/DocumentItems";
import { goodsItems } from "./deliveryNote";
import { formatSaleTimestamp } from "./saleText";
import { customerLabel } from "../types/customer";
import { formatOrderNumber } from "../types/customerOrder";
import { formatReceiptNumber } from "../types/sale";
import type { SaleWithItems } from "../types/sale";

/** What a production sheet shows, of an open or a completed sale. */
export interface ProductionSheet {
  /** The name of the sale at the checkout, e.g. "Frau Muster". */
  name: string;
  /** Of the completed sale, otherwise when the sheet was opened. */
  date: string;
  /** Null while the sale isn't completed. */
  receiptNumber: string | null;
  orderNumber: string | null;
  pickupNumber: string | null;
  items: GoodsItem[];
}

export function saleProductionSheet({ sale, items }: SaleWithItems): ProductionSheet {
  const receiptNumber = formatReceiptNumber(sale.id);
  const customer = customerLabel(sale.customerName ?? "", sale.customerCompany);
  return {
    name: sale.label || customer || `Verkauf ${receiptNumber}`,
    date: formatSaleTimestamp(sale.timestamp),
    receiptNumber,
    orderNumber: sale.customerOrderId === null ? null : formatOrderNumber(sale.customerOrderId),
    pickupNumber: sale.pickupNumber?.trim() || null,
    items: goodsItems(items),
  };
}
