import { Button } from "../../atoms/Button";
import { formatChf } from "../../../lib/money/change";
import { CHECKOUT_PAYMENT_METHODS, PAYMENT_METHOD_LABELS } from "../../../types/sale";
import type { PaymentMethod } from "../../../types/sale";

export interface CheckoutBarProps {
  /** Of the cart, before the sale discount, which is given on the payment screen. */
  subtotalCents: number;
  /** A line discount is invalid, say. */
  blocked: boolean;
  onPay: (method: PaymentMethod) => void;
  onCancel: () => void;
}

/** Below the cart: the total and one large button per payment method, as on any till. */
export function CheckoutBar({ subtotalCents, blocked, onPay, onCancel }: CheckoutBarProps) {
  return (
    <div className="checkout-bar">
      <div className="checkout-bar-total">
        <span>Total</span>
        <strong>{formatChf(subtotalCents)} CHF</strong>
      </div>
      <div className="checkout-bar-methods">
        {CHECKOUT_PAYMENT_METHODS.map((method) => (
          <Button key={method} type="button" size="lg" disabled={blocked} onClick={() => onPay(method)}>
            {PAYMENT_METHOD_LABELS[method]}
          </Button>
        ))}
      </div>
      <Button type="button" variant="secondary" onClick={onCancel}>
        Verkauf abbrechen
      </Button>
    </div>
  );
}
