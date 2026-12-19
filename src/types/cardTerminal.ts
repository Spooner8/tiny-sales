// TypeScript mirror of src-tauri/src/features/card_terminal/model.rs. The
// provider is the tag: a new provider is a new member of both unions.

export type ProviderSettings =
  | { provider: "none" }
  | {
      provider: "sumUpSolo";
      merchantCode: string;
      /** The key itself is never sent to the page. */
      apiKeySet: boolean;
      readerId: string | null;
      readerName: string;
      /** For Tap to Pay on a phone; no secret. */
      affiliateKey: string;
      appId: string;
    };

/** Which payment methods of the checkout a terminal takes; each provider says it. */
export type TerminalOffer = "card" | "twint" | "cardAndTwint";

export type CardTerminalSettings = ProviderSettings & {
  /** The checkout can start card payments on the terminal. */
  ready: boolean;
  offers: TerminalOffer | null;
  /** Providers this computer can refund payments of: needs their access, not a connected terminal. */
  refundProviders: string[];
  /** Access kept of providers switched away from. */
  storedTerminals: { provider: string; merchantCode: string }[];
};

export type PaidWith = "card" | "twint";

/** A payment the terminal took (or may have) whose sale isn't booked. */
export interface PendingCardPayment {
  reference: string;
  label: string;
  paymentId: string;
  amountCents: number;
  /** Seconds since 1970. */
  startedAt: number;
}

/** A refund at the provider that isn't done: it failed, or has to be done by hand. */
export interface PendingCardRefund {
  reference: string;
  label: string;
  amountCents: number;
  /** None: refunded by hand. */
  paymentRef: string | null;
  /** The provider that took the payment: where the refund goes. */
  provider: string | null;
  startedAt: number;
  error: string | null;
}

export interface RefundOutcome {
  refunded: boolean;
  /** Why not; none if it has to be done by hand. */
  error: string | null;
}

export interface StartedCardPayment {
  paymentId: string;
  /** The provider's reference of the payment, kept with the sale to refund it. */
  paymentRef: string | null;
  /** The terminal took this money already: book the sale, don't charge again. */
  alreadyPaid: boolean;
  paidWith: PaidWith | null;
}

export type CardTerminalProvider = ProviderSettings["provider"];

/** What is saved; a key left out keeps the saved one. */
export type CardTerminalInput =
  | { provider: "none" }
  | {
      provider: "sumUpSolo";
      merchantCode: string;
      apiKey: string | null;
      /** Left out: the saved one stays. Empty: removed. */
      affiliateKey?: string;
      appId?: string;
    };

export interface TerminalStatus {
  online: boolean;
  detail: string;
}

export type CardPaymentStatus = "pending" | "successful" | "failed" | "cancelled";

export interface CardPayment {
  status: CardPaymentStatus;
  paidWith: PaidWith | null;
  paymentRef: string | null;
}

export const CARD_TERMINAL_PROVIDER_LABELS: Record<CardTerminalProvider, string> = {
  none: "Kein Kartenterminal",
  sumUpSolo: "SumUp Solo",
};

export const CARD_TERMINAL_PROVIDERS = Object.keys(CARD_TERMINAL_PROVIDER_LABELS) as CardTerminalProvider[];
