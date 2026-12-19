import type { CardTerminalSettings } from "../types/cardTerminal";
import { PAYMENT_METHOD_LABELS } from "../types/sale";
import type { PaymentMethod } from "../types/sale";

/** The label of the one button a terminal that offers card and Twint together gets. */
export const CARD_AND_TWINT_LABEL = "Karte/Twint";

/** The payment methods the card terminal of this computer takes; none without a working one. */
export function terminalMethods(settings: CardTerminalSettings | undefined): readonly PaymentMethod[] {
  if (!settings?.ready) return [];
  switch (settings.offers) {
    case "card":
      return ["Card"];
    case "twint":
      return ["Twint"];
    case "cardAndTwint":
      return ["Card", "Twint"];
    default:
      return [];
  }
}

export function isCombined(methods: readonly PaymentMethod[]): boolean {
  return methods.includes("Card") && methods.includes("Twint");
}

/** A payment method as the checkout names it: «Karte/Twint» where the terminal takes both. */
export function paymentLabel(method: PaymentMethod, terminal: readonly PaymentMethod[]): string {
  return isCombined(terminal) && terminal.includes(method) ? CARD_AND_TWINT_LABEL : PAYMENT_METHOD_LABELS[method];
}

/**
 * The buttons (or list entries) for `methods`: where the terminal takes card
 * and Twint together they are one, which pays as `Card` until the terminal
 * says how the customer paid.
 */
export function paymentChoices(
  methods: readonly PaymentMethod[],
  terminal: readonly PaymentMethod[],
): { method: PaymentMethod; label: string }[] {
  const merge = isCombined(terminal);
  const choices: { method: PaymentMethod; label: string }[] = [];
  for (const method of methods) {
    if (merge && method === "Twint" && methods.includes("Card")) continue;
    choices.push({ method: merge && method === "Twint" ? "Card" : method, label: paymentLabel(method, terminal) });
  }
  return choices;
}
