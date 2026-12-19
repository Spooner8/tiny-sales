import { cardTerminalApi } from "./api/cardTerminal";
import { formatChf } from "./money/change";
import { addInfoNotice } from "./receivedSales";
import { formatReceiptNumber } from "../types/sale";
import type { CardTerminalSettings } from "../types/cardTerminal";
import type { PaymentMethod, Sale, SaleReturn } from "../types/sale";

const WHERE = "Verkäufe (Offene Rückerstattungen)";

export function isCardOrTwint(method: PaymentMethod): boolean {
  return method === "Card" || method === "Twint";
}

/** This computer has a card terminal provider (or kept access of one) refunds can be asked of. */
export function hasRefundProvider(settings: CardTerminalSettings | undefined): boolean {
  return !!settings && (settings.provider !== "none" || settings.refundProviders.length > 0);
}

/**
 * Whether the refund of `sale` goes to its provider by itself: the sale knows
 * the payment (its reference and provider), and this computer has the access
 * of that very provider. A connected terminal isn't needed.
 */
export function refundsAutomatically(sale: Sale, settings: CardTerminalSettings | undefined): boolean {
  return (
    !!settings &&
    isCardOrTwint(sale.paymentMethod) &&
    !!sale.cardPaymentRef &&
    !!sale.cardProvider &&
    settings.refundProviders.includes(sale.cardProvider)
  );
}

/**
 * After a return was booked to card or Twint: asks the provider that took the
 * payment to refund it, or leaves it in the list of open refunds to be done by
 * hand (a sale without reference, or without access to its provider). Says what came of it.
 */
export async function refundAtProvider(sale: Sale, booked: SaleReturn): Promise<void> {
  if (!isCardOrTwint(booked.refundMethod)) return;
  try {
    const settings = await cardTerminalApi.getSettings();
    if (!hasRefundProvider(settings)) return;
    const automatic = refundsAutomatically(sale, settings);
    const amount = `CHF ${formatChf(booked.totalRefundCents)}`;
    const outcome = await cardTerminalApi.refund({
      reference: `return-${booked.id}`,
      label: `Retoure zu Quittung ${formatReceiptNumber(sale.id)}`,
      amountCents: booked.totalRefundCents,
      paymentRef: automatic ? sale.cardPaymentRef : null,
      provider: automatic ? sale.cardProvider : null,
    });
    if (outcome.refunded) {
      addInfoNotice(`Retoure gebucht. Die Rückerstattung von ${amount} wurde beim Zahlungsanbieter ausgelöst.`);
    } else if (outcome.error) {
      addInfoNotice(
        `Retoure gebucht, aber die Rückerstattung von ${amount} ist fehlgeschlagen: ${outcome.error}. Sie bleibt offen unter ${WHERE}.`,
      );
    } else {
      addInfoNotice(
        `Retoure gebucht. ACHTUNG: ${amount} müssen im Konto des Zahlungsanbieters von Hand erstattet werden. Sie sind offen unter ${WHERE}.`,
      );
    }
  } catch (err) {
    addInfoNotice(
      `Retoure gebucht, aber die Rückerstattung konnte nicht ausgelöst werden: ${err instanceof Error ? err.message : String(err)}. Bitte im Konto des Zahlungsanbieters prüfen.`,
    );
  }
}
