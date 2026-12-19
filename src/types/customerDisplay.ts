// What a till shows its customer on a customer display. The till describes
// it (its checkout knows the sale) and the main till passes it on unchanged
// to the displays of that till (src-tauri/src/features/devices/display.rs).
// Shared by the till and the display page (src/display), so plain data only.

export interface CustomerDisplayLine {
  name: string;
  quantity: number;
  unitPriceCents: number;
  /** quantity × unit price. */
  totalCents: number;
  /** e.g. "statt 25.00" for a reduced price. */
  note: string | null;
  /** The extra information on the article (e.g. a name to print); line breaks kept. */
  detail?: string | null;
}

export interface CustomerDisplayPayment {
  /** e.g. "Bar", "Karte". */
  methodLabel: string;
  /** Cash given; null for other payment methods. */
  givenCents: number | null;
  changeCents: number | null;
}

export type CustomerDisplayState =
  /** No sale under way: the shop's logo and a welcome. */
  | { kind: "idle" }
  /** The sale being rung up, with the payment being confirmed (if it is). */
  | {
      kind: "sale";
      lines: CustomerDisplayLine[];
      subtotalCents: number;
      discountLabel: string | null;
      discountCents: number;
      totalCents: number;
      payment: CustomerDisplayPayment | null;
    }
  /** Booked: what was paid, and a thank-you. */
  | { kind: "done"; totalCents: number; payment: CustomerDisplayPayment };

export const IDLE_DISPLAY: CustomerDisplayState = { kind: "idle" };
