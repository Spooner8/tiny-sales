import { Button } from "../../atoms/Button";
import { formatChf } from "../../../lib/money/change";
import { useCardTerminalSettingsQuery } from "../../../hooks/useCardTerminal";
import { paymentChoices, terminalMethods } from "../../../lib/paymentChoices";
import { CHECKOUT_PAYMENT_METHODS } from "../../../types/sale";
import type { PaymentMethod } from "../../../types/sale";

export interface CheckoutBarProps {
  /** Of the cart, after the sale discount. */
  totalCents: number;
  /** The sale discount in it, shown if there is one. */
  discountCents: number;
  /** A line discount is invalid, say. */
  blocked: boolean;
  onPay: (method: PaymentMethod) => void;
  onCancel: () => void;
}

/** Below the cart: the total and one large button per payment method, as on any till. */
export function CheckoutBar({ totalCents, discountCents, blocked, onPay, onCancel }: CheckoutBarProps) {
  const { data: terminal } = useCardTerminalSettingsQuery();
  const choices = paymentChoices(CHECKOUT_PAYMENT_METHODS, terminalMethods(terminal));
  return (
    <div className="checkout-bar">
      <div className="checkout-bar-total">
        <span>Total</span>
        <strong>{formatChf(totalCents)} CHF</strong>
        {discountCents > 0 && <small>inkl. Rabatt −{formatChf(discountCents)}</small>}
      </div>
      <div className="checkout-bar-methods">
        {choices.map(({ method, label }) => (
          <Button key={method} type="button" size="lg" disabled={blocked} onClick={() => onPay(method)}>
            {label}
          </Button>
        ))}
      </div>
      <Button type="button" variant="secondary" onClick={onCancel}>
        Verkauf abbrechen
      </Button>
    </div>
  );
}
