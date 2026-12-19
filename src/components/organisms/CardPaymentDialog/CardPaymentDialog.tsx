import { useEffect, useRef, useState } from "react";

import { Button } from "../../atoms/Button";
import { Modal } from "../../molecules/Modal";
import { cardTerminalApi } from "../../../lib/api/cardTerminal";
import { useTestModeQuery } from "../../../hooks/useSettings";
import { formatChf } from "../../../lib/money/change";
import type { PaidWith } from "../../../types/cardTerminal";

const POLL_MS = 1500;

type Phase =
  | { kind: "starting" }
  | { kind: "waiting"; paymentId: string }
  | { kind: "ended"; message: string }
  | { kind: "error"; message: string };

export interface CardPaymentDialogProps {
  amountCents: number;
  /** What is paid (see PaymentPanel): a payment started before for it is resumed, not charged again. */
  reference: string;
  name: string;
  /** The terminal reports the payment as successful, and how the customer paid if it says. */
  onPaid: (paidWith: PaidWith | null, paymentRef: string | null) => void;
  onClose: () => void;
}

/** Sends the amount to the card terminal and waits for the customer to pay. */
export function CardPaymentDialog({ amountCents, reference, name, onPaid, onClose }: CardPaymentDialogProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "starting" });
  const [cancelling, setCancelling] = useState(false);
  const [connectionTrouble, setConnectionTrouble] = useState(false);
  const { data: testMode } = useTestModeQuery();
  const started = useRef(false);
  const paid = useRef(false);

  async function begin() {
    setPhase({ kind: "starting" });
    setCancelling(false);
    setConnectionTrouble(false);
    try {
      const started = await cardTerminalApi.startPayment(amountCents, reference, name);
      if (started.alreadyPaid) {
        // An earlier try of this sale was paid: only the booking is missing.
        if (!paid.current) {
          paid.current = true;
          onPaid(started.paidWith, started.paymentRef);
        }
        return;
      }
      setPhase({ kind: "waiting", paymentId: started.paymentId });
    } catch (err) {
      setPhase({ kind: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }

  // Once: a payment must never be started twice.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void begin();
  }, []);

  const paymentId = phase.kind === "waiting" ? phase.paymentId : null;
  useEffect(() => {
    if (!paymentId) return;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const { status, paidWith, paymentRef } = await cardTerminalApi.getPayment(paymentId);
        setConnectionTrouble(false);
        if (status === "successful" && !paid.current) {
          paid.current = true;
          clearInterval(timer);
          onPaid(paidWith, paymentRef);
        } else if (status === "failed" || status === "cancelled") {
          clearInterval(timer);
          setPhase({
            kind: "ended",
            message: status === "cancelled" ? "Die Zahlung wurde abgebrochen." : "Die Zahlung wurde nicht abgeschlossen.",
          });
        }
      } catch {
        // The payment goes on at the terminal; keep asking.
        setConnectionTrouble(true);
      } finally {
        busy = false;
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [paymentId]);

  async function cancel() {
    setCancelling(true);
    try {
      await cardTerminalApi.cancelPayment();
    } catch (err) {
      setCancelling(false);
      setPhase({ kind: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }

  const waiting = phase.kind === "starting" || phase.kind === "waiting";
  return (
    <Modal open title="Zahlung mit Karte" onClose={() => !waiting && onClose()}>
      <div className="card-payment">
        <p className="card-payment-amount">{formatChf(amountCents)} CHF</p>
        {testMode && (
          <p className="field-error">
            Test-Modus: Das Kartenterminal belastet trotzdem echt, ausser es ist ein Testkonto von SumUp eingerichtet.
          </p>
        )}
        {waiting && (
          <>
            <p>
              {phase.kind === "starting"
                ? "Der Betrag wird an das Kartenterminal geschickt..."
                : cancelling
                  ? "Die Zahlung wird abgebrochen..."
                  : "Bitte am Kartenterminal bezahlen."}
            </p>
            {connectionTrouble && <p className="field-error">Die Verbindung zu SumUp ist unterbrochen, es wird weiter versucht.</p>}
            <div className="form-actions">
              <Button type="button" variant="secondary" disabled={phase.kind !== "waiting" || cancelling} onClick={() => void cancel()}>
                Abbrechen
              </Button>
            </div>
          </>
        )}
        {(phase.kind === "ended" || phase.kind === "error") && (
          <>
            <p className="field-error">{phase.message}</p>
            <div className="form-actions">
              <Button type="button" onClick={() => void begin()}>
                Erneut versuchen
              </Button>
              <Button type="button" variant="secondary" onClick={onClose}>
                Zurück
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
