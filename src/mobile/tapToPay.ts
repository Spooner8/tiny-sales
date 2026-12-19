// Tap to Pay on the phone through the SumUp app (SumUp's "Payment Switch"): the page opens a
// sumupmerchant:// link, the customer pays in the SumUp app, which comes back to this page.
// What is paid is decided and checked by the till, which asks SumUp; the link only starts it.

import type { PhoneSaleInput } from "./api";

const PAYMENT_KEY = "tiny-sales-phone-payment";

/** A payment started and not settled yet; kept, so closing the page or coming back later still finds it. */
export interface PendingPayment {
  paymentId: string;
  title: string;
  totalCents: number;
  affiliateKey: string;
  appId: string;
  /** The sale as it was when the payment started: booked from this once SumUp has the payment. */
  sale: PhoneSaleInput;
}

export function loadPayment(): PendingPayment | null {
  try {
    const stored = JSON.parse(localStorage.getItem(PAYMENT_KEY) ?? "null");
    if (stored && typeof stored.paymentId === "string" && Number.isInteger(stored.totalCents) && stored.sale) {
      return {
        paymentId: stored.paymentId,
        sale: stored.sale,
        title: typeof stored.title === "string" ? stored.title : "",
        totalCents: stored.totalCents,
        affiliateKey: typeof stored.affiliateKey === "string" ? stored.affiliateKey : "",
        appId: typeof stored.appId === "string" ? stored.appId : "",
      };
    }
  } catch {
    // Unreadable: none.
  }
  return null;
}

export function savePayment(payment: PendingPayment | null) {
  if (payment) localStorage.setItem(PAYMENT_KEY, JSON.stringify(payment));
  else localStorage.removeItem(PAYMENT_KEY);
}

/** What the SumUp app reported when it came back, from the address of this page (`smp-tx-code`). */
export function returnedTxCode(): string | null {
  return new URLSearchParams(window.location.search).get("smp-tx-code");
}

/** What the SumUp app reported when it came back (`smp-status`: success, failed, invalidstate); none if it didn't. */
export function returnedStatus(): string | null {
  return new URLSearchParams(window.location.search).get("smp-status");
}

/** The address has what the SumUp app added when it came back; a reload must not read it again. */
export function forgetReturn() {
  if (window.location.search) window.history.replaceState(null, "", window.location.pathname + window.location.hash);
}

export function isAndroid(): boolean {
  return /Android/.test(navigator.userAgent);
}

/** The link that opens the SumUp app for this payment; the two systems name some parameters differently. */
export function sumUpLink(payment: PendingPayment): string {
  const amount = (payment.totalCents / 100).toFixed(2);
  const back = `${window.location.origin}/?pay=${encodeURIComponent(payment.paymentId)}`;
  const params = new URLSearchParams({
    "affiliate-key": payment.affiliateKey,
    currency: "CHF",
    title: payment.title,
    // Found again at SumUp by this, to check the payment.
    "foreign-tx-id": payment.paymentId,
  });
  if (isAndroid()) {
    params.set("app-id", payment.appId);
    params.set("total", amount);
    // Older versions of the SumUp app know only this name.
    params.set("amount", amount);
    params.set("callback", back);
  } else {
    params.set("amount", amount);
    params.set("callbacksuccess", back);
    params.set("callbackfail", back);
  }
  return `sumupmerchant://pay/1.0?${params.toString()}`;
}
