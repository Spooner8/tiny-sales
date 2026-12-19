import { formatChf } from "./money/change";
import { orderDiscountLabel } from "./saleText";
import type { CustomerDisplayLine, CustomerDisplayPayment, CustomerDisplayState } from "../types/customerDisplay";
import { PAYMENT_METHOD_LABELS } from "../types/sale";
import type { PaymentMethod, Sale, SaleDiscount } from "../types/sale";

// What the till shows on its customer display, built from what its checkout
// shows (see types/customerDisplay.ts).

export interface DisplayItem {
  name: string;
  quantity: number;
  unitPriceCents: number;
  /** The regular price; a lower unit price shows "statt …". */
  listPriceCents: number;
  /** The extra information on the article. */
  detail?: string | null;
}

export function displayLine(item: DisplayItem): CustomerDisplayLine {
  return {
    name: item.name,
    quantity: item.quantity,
    unitPriceCents: item.unitPriceCents,
    totalCents: item.unitPriceCents * item.quantity,
    detail: item.detail || null,
    note: item.unitPriceCents < item.listPriceCents ? `statt ${formatChf(item.listPriceCents)}` : null,
  };
}

/** The payment being confirmed or made; the change only for cash. */
export function displayPayment(method: PaymentMethod, givenCents: number | null, totalCents: number): CustomerDisplayPayment {
  const cash = method === "Cash" && givenCents !== null;
  return {
    methodLabel: PAYMENT_METHOD_LABELS[method],
    givenCents: cash ? givenCents : null,
    changeCents: cash ? givenCents - totalCents : null,
  };
}

/** The sale being rung up; `payment` while it is being confirmed. */
export function saleDisplay(
  items: DisplayItem[],
  discount: SaleDiscount | null,
  discountCents: number,
  payment: { method: PaymentMethod; givenCents: number | null } | null,
): CustomerDisplayState {
  const lines = items.map(displayLine);
  const subtotalCents = lines.reduce((sum, line) => sum + line.totalCents, 0);
  const totalCents = subtotalCents - discountCents;
  return {
    kind: "sale",
    lines,
    subtotalCents,
    discountLabel: discountCents > 0 ? orderDiscountLabel(discount) : null,
    discountCents,
    totalCents,
    payment: payment ? displayPayment(payment.method, payment.givenCents, totalCents) : null,
  };
}

/** A booked sale: what was paid, and a thank-you. */
export function doneDisplay(sale: Sale): CustomerDisplayState {
  return {
    kind: "done",
    totalCents: sale.totalCents,
    payment: {
      methodLabel: PAYMENT_METHOD_LABELS[sale.paymentMethod],
      givenCents: sale.paymentMethod === "Cash" ? sale.cashGivenCents : null,
      changeCents: sale.paymentMethod === "Cash" ? sale.changeCents : null,
    },
  };
}
