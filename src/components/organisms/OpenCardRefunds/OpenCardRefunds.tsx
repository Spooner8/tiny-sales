import { Button } from "../../atoms/Button";
import { useCardRefundsQuery, useClearCardRefund, useRetryCardRefund } from "../../../hooks/useCardTerminal";
import { formatChf } from "../../../lib/money/change";
import { CARD_TERMINAL_PROVIDER_LABELS } from "../../../types/cardTerminal";
import type { CardTerminalProvider } from "../../../types/cardTerminal";

/** Refunds to cards that haven't gone through: to try again or to do in the SumUp account. */
export function OpenCardRefunds() {
  const { data: refunds } = useCardRefundsQuery();
  const retry = useRetryCardRefund();
  const clear = useClearCardRefund();
  if (!refunds || refunds.length === 0) return null;
  const retrying = retry.isPending ? retry.variables : null;
  return (
    <div className="open-card-refunds">
      <h3>Offene Rückerstattungen</h3>
      <p className="muted">
        Die Retoure ist gebucht, aber das Geld ist noch nicht an den Kunden zurück. Es kann hier erneut beim Zahlungsanbieter
        angefordert oder in dessen Konto von Hand erstattet werden. Danach bei «Erledigt» entfernen.
      </p>
      <ul>
        {refunds.map((refund) => (
          <li key={refund.reference}>
            {refund.label}: CHF {formatChf(refund.amountCents)}
            {refund.provider ? ` über ${CARD_TERMINAL_PROVIDER_LABELS[refund.provider as CardTerminalProvider] ?? refund.provider}` : ""}
            {refund.error ? ` (${refund.error})` : refund.paymentRef ? "" : " (von Hand)"}{" "}
            {refund.paymentRef && refund.provider && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={retry.isPending}
                onClick={() => retry.mutate(refund.reference)}
              >
                {retrying === refund.reference ? "Wird versucht..." : "Erneut versuchen"}
              </Button>
            )}{" "}
            <Button type="button" variant="secondary" size="sm" disabled={clear.isPending} onClick={() => clear.mutate(refund.reference)}>
              Erledigt
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
