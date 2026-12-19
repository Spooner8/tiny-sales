import { invokeCommand } from "./client";
import type {
  CardPayment,
  CardTerminalInput,
  CardTerminalSettings,
  PendingCardPayment,
  PendingCardRefund,
  RefundOutcome,
  StartedCardPayment,
  TerminalStatus,
} from "../../types/cardTerminal";

export const cardTerminalApi = {
  getSettings: () => invokeCommand<CardTerminalSettings>("get_card_terminal_settings"),
  saveSettings: (input: CardTerminalInput) => invokeCommand<CardTerminalSettings>("save_card_terminal_settings", { input }),
  setup: (pairingCode: string, name: string | null) =>
    invokeCommand<CardTerminalSettings>("setup_card_terminal", { pairingCode, name }),
  test: () => invokeCommand<TerminalStatus>("test_card_terminal"),
  /** A payment started before for the same reference is resumed, never charged twice. */
  startPayment: (amountCents: number, reference: string, label: string) =>
    invokeCommand<StartedCardPayment>("start_card_payment", { amountCents, reference, label }),
  clearPayment: (reference: string) => invokeCommand<void>("clear_card_payment", { reference }),
  listPayments: () => invokeCommand<PendingCardPayment[]>("list_card_payments"),
  getPayment: (paymentId: string) => invokeCommand<CardPayment>("get_card_payment", { paymentId }),
  forgetTerminal: (provider: string) => invokeCommand<CardTerminalSettings>("forget_card_terminal", { provider }),
  refund: (args: {
    reference: string;
    label: string;
    amountCents: number;
    paymentRef: string | null;
    provider: string | null;
  }) =>
    invokeCommand<RefundOutcome>("refund_card_payment", args),
  retryRefund: (reference: string) => invokeCommand<RefundOutcome>("retry_card_refund", { reference }),
  clearRefund: (reference: string) => invokeCommand<void>("clear_card_refund", { reference }),
  listRefunds: () => invokeCommand<PendingCardRefund[]>("list_card_refunds"),
  cancelPayment: () => invokeCommand<void>("cancel_card_payment"),
};
