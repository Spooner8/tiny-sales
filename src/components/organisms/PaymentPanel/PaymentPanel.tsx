import { useEffect, useState } from "react";

import { Button } from "../../atoms/Button";
import { Input } from "../../atoms/Input";
import { Select } from "../../atoms/Select";
import { FormField } from "../../molecules/FormField";
import { SaleDiscountFields } from "../../molecules/SaleDiscountFields";
import { CardPaymentDialog } from "../CardPaymentDialog";
import { useHelpTopic } from "../HelpDialog";
import { useCardTerminalSettingsQuery } from "../../../hooks/useCardTerminal";
import { PAYING_TOPIC } from "../../../lib/help/topics";
import { isCombined, paymentChoices, paymentLabel, terminalMethods } from "../../../lib/paymentChoices";
import { breakDownChange, DENOMINATIONS, formatChf } from "../../../lib/money/change";
import { formatPercent, parseSaleDiscount, saleDiscountCents } from "../../../lib/money/discount";
import type { DiscountableLine, SaleDiscountDraft } from "../../../lib/money/discount";
import { CHECKOUT_PAYMENT_METHODS } from "../../../types/sale";
import type { PaymentMethod, SaleDiscount } from "../../../types/sale";

export interface PaymentConfirmDetails {
  paymentMethod: PaymentMethod;
  cashGivenCents: number | null;
  pickupNumber: string | null;
  discount: SaleDiscount | null;
  /** Set when the card terminal already took this amount: the sale has to be booked, whatever happens. */
  cardChargedCents?: number;
  /** What the terminal reported for that payment, kept with the sale to refund it. */
  cardPaymentRef?: string | null;
  cardProvider?: string | null;
}

export interface PaymentPanelProps {
  /** Cart lines after promotions and line discounts, before the sale discount. */
  lines: DiscountableLine[];
  /** Sale discount and pickup number are kept with the open sale. */
  discountDraft: SaleDiscountDraft;
  onDiscountDraftChange: (draft: SaleDiscountDraft) => void;
  /** Without these, there is no pickup number field (e.g. for orders). */
  pickupNumber?: string;
  onPickupNumberChange?: (pickupNumber: string) => void;
  /** Defaults to everything paid at the checkout. */
  paymentMethods?: readonly PaymentMethod[];
  initialPaymentMethod?: PaymentMethod;
  /** Leads to the review; nothing is booked yet. */
  confirmLabel?: string;
  /** Books the sale after the review. */
  bookLabel?: string;
  /** Without onCancel there is no cancel button, e.g. when completing an order. */
  cancelLabel?: string;
  /** Prevents completing the sale, e.g. while a line discount is invalid. */
  blocked?: boolean;
  submitting?: boolean;
  errorMessage?: string | null;
  /** Called with the reviewed payment when it is booked. */
  onConfirm: (details: PaymentConfirmDetails) => void;
  /**
   * Called when the review starts (e.g. to open the cash drawer) and with
   * null when it is left again to change the payment.
   */
  onReviewChange?: (details: PaymentConfirmDetails | null) => void;
  onCancel?: () => void;
  /** Leads back to the cart without cancelling the sale. */
  onBack?: () => void;
  /**
   * What is paid and how the cashier calls it. Needed to pay at the card
   * terminal: the reference makes a payment started twice for the same sale
   * one (it is never charged again), the name is shown in the settings if
   * the sale isn't booked after all.
   */
  paymentReference?: string;
  paymentName?: string;
  /**
   * The sale discount is given elsewhere (at the checkout, before the method
   * is chosen). Together with `paymentMethodLocked`, a method other than cash
   * has nothing to enter: the panel opens at the confirmation, and a terminal
   * gets the amount right away.
   */
  discountFieldsHidden?: boolean;
  /** The method was chosen before (at the checkout's buttons) and is only shown here. */
  paymentMethodLocked?: boolean;
  /** Shows the production sheet of the sale; without it there is no such button. */
  onProductionSheet?: () => void;
}

function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Empty counts as nothing given yet; null means the input isn't a valid amount. */
function parseCashInput(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  if (!/^\d+([.,]\d{1,2})?$/.test(trimmed)) return null;
  return Math.round(Number.parseFloat(trimmed.replace(",", ".")) * 100);
}

export function PaymentPanel({
  lines,
  discountDraft,
  onDiscountDraftChange,
  pickupNumber,
  onPickupNumberChange,
  paymentMethods = CHECKOUT_PAYMENT_METHODS,
  initialPaymentMethod = "Cash",
  confirmLabel = "Verkauf abschliessen",
  bookLabel = "Verbuchen",
  cancelLabel = "Verkauf abbrechen",
  blocked,
  submitting,
  errorMessage,
  onConfirm,
  onReviewChange,
  onCancel,
  onBack,
  paymentMethodLocked,
  onProductionSheet,
  paymentReference,
  paymentName,
  discountFieldsHidden,
}: PaymentPanelProps) {
  useHelpTopic(PAYING_TOPIC);
  const subtotalCents = lines.reduce((sum, line) => sum + line.lineTotalCents, 0);
  const hasDiscountedLines = lines.some((line) => line.discounted);
  const { discount, error: discountError } = parseSaleDiscount(discountDraft, subtotalCents);
  const discountCents = saleDiscountCents(lines, discount);
  const totalCents = subtotalCents - discountCents;

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(initialPaymentMethod);
  // The amount field is the single source of truth for the cash given;
  // denomination buttons add to it, the counts only label the buttons.
  const [cashInput, setCashInput] = useState("");
  const [tenderedCounts, setTenderedCounts] = useState<Record<number, number>>({});
  // The payment to confirm before it is booked. The inputs above keep their
  // state meanwhile, so going back shows them as they were.
  const [review, setReview] = useState<PaymentConfirmDetails | null>(null);
  // Paying by card goes through the card terminal, if this computer has one.
  const { data: cardTerminal } = useCardTerminalSettingsQuery();
  const [cardDialog, setCardDialog] = useState(false);
  // Once the terminal took the money, the sale must be booked, not charged again.
  const [cardPaid, setCardPaid] = useState<{ cents: number; method: PaymentMethod; ref: string | null; provider: string | null } | null>(null);
  const terminal = terminalMethods(cardTerminal);
  const skipsInput = discountFieldsHidden === true && paymentMethodLocked === true && paymentMethod !== "Cash";
  const viaTerminal = (method: PaymentMethod) => paymentReference !== undefined && terminal.includes(method);

  const parsedCents = parseCashInput(cashInput);
  const cashInvalid = parsedCents === null;
  const tenderedCents = parsedCents ?? 0;
  const changeCents = tenderedCents - totalCents;
  const changeBreakdown = changeCents > 0 ? breakDownChange(changeCents) : [];
  const cashInsufficient = paymentMethod === "Cash" && (cashInvalid || tenderedCents < totalCents);

  function addDenomination(cents: number) {
    setTenderedCounts((prev) => ({ ...prev, [cents]: (prev[cents] ?? 0) + 1 }));
    setCashInput(centsToInput(tenderedCents + cents));
  }

  function setManualCash(value: string) {
    setCashInput(value);
    // Typed amounts no longer correspond to the clicked notes/coins.
    setTenderedCounts({});
  }

  function resetDenominations() {
    setCashInput("");
    setTenderedCounts({});
  }

  function startReview() {
    const details: PaymentConfirmDetails = {
      paymentMethod,
      cashGivenCents: paymentMethod === "Cash" ? tenderedCents : null,
      pickupNumber: pickupNumber?.trim() ? pickupNumber.trim() : null,
      discount,
    };
    setReview(details);
    onReviewChange?.(details);
    if (skipsInput && viaTerminal(paymentMethod)) setCardDialog(true);
  }

  // Nothing to enter for a method other than cash: straight to the confirmation.
  useEffect(() => {
    if (skipsInput) startReview();
  }, []);

  function book(details: PaymentConfirmDetails) {
    if (cardPaid !== null) onConfirm({ ...details, paymentMethod: cardPaid.method, cardChargedCents: cardPaid.cents, cardPaymentRef: cardPaid.ref, cardProvider: cardPaid.provider });
    else if (viaTerminal(details.paymentMethod)) setCardDialog(true);
    else onConfirm(details);
  }

  function leaveReview() {
    setReview(null);
    onReviewChange?.(null);
    // There is no input page to go back to.
    if (skipsInput) onBack?.();
  }

  if (review) {
    const cash = review.paymentMethod === "Cash";
    return (
      <div className="payment-panel payment-review">
        <h3 className="payment-review-title">Zahlung bestätigen</h3>
        <dl className="payment-summary">
          <dt className="payment-summary-total">Total</dt>
          <dd className="payment-summary-total">{formatChf(totalCents)} CHF</dd>
          <dt>Zahlart</dt>
          <dd>{paymentLabel(review.paymentMethod, terminal)}</dd>
          {cash && (
            <>
              <dt>Gegeben</dt>
              <dd>{formatChf(review.cashGivenCents ?? 0)} CHF</dd>
              <dt>Rückgeld</dt>
              <dd>{formatChf((review.cashGivenCents ?? 0) - totalCents)} CHF</dd>
            </>
          )}
        </dl>
        {cash && changeBreakdown.length > 0 && (
          <div className="change-breakdown">
            <ul>
              {changeBreakdown.map((entry) => (
                <li key={entry.denomination.cents}>
                  {entry.count}× {entry.denomination.label}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="muted">
          Erst mit «{bookLabel}» wird der Verkauf gespeichert. Mit «Zurück» lassen sich Zahlart und Betrag noch ändern.
        </p>

        {cardPaid !== null && (
          <p className="field-error">
            Die Karte wurde bereits belastet. Der Verkauf muss jetzt verbucht werden, damit nicht ein zweites Mal bezahlt wird.
          </p>
        )}
        {errorMessage && <p className="field-error">{errorMessage}</p>}
        {cardDialog && (
          <CardPaymentDialog
            amountCents={totalCents}
            reference={paymentReference ?? ""}
            name={paymentName ?? ""}
            onPaid={(paidWith, paymentRef) => {
              // Where the terminal takes card and Twint, it says which one the customer used.
              const method: PaymentMethod =
                isCombined(terminal) && paidWith ? (paidWith === "twint" ? "Twint" : "Card") : review.paymentMethod;
              setCardDialog(false);
              const provider = cardTerminal?.provider ?? null;
              setCardPaid({ cents: totalCents, method, ref: paymentRef, provider });
              onConfirm({
                ...review,
                paymentMethod: method,
                cardChargedCents: totalCents,
                cardPaymentRef: paymentRef,
                cardProvider: provider,
              });
            }}
            // Failed or given up: back to the step before, where another method can be chosen.
            onClose={() => {
              setCardDialog(false);
              leaveReview();
            }}
          />
        )}

        <div className="form-actions">
          <Button type="button" autoFocus disabled={submitting} onClick={() => book(review)}>
            {submitting ? "Wird verbucht..." : bookLabel}
          </Button>
          <Button type="button" variant="secondary" disabled={submitting || cardPaid !== null} onClick={leaveReview}>
            Zurück
          </Button>
          {onProductionSheet && (
            <Button type="button" variant="secondary" onClick={onProductionSheet}>
              Produktionsschein
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="payment-panel">
      {!discountFieldsHidden && (
        <SaleDiscountFields
          draft={discountDraft}
          onChange={onDiscountDraftChange}
          subtotalCents={subtotalCents}
          hasDiscountedLines={hasDiscountedLines}
          error={discountError}
        />
      )}

      <dl className="payment-summary">
        {discountCents > 0 && (
          <>
            <dt>Zwischensumme</dt>
            <dd>{formatChf(subtotalCents)} CHF</dd>
            <dt>Gesamtrabatt{discount?.kind === "percent" ? ` ${formatPercent(discount.value)}` : ""}</dt>
            <dd>−{formatChf(discountCents)} CHF</dd>
          </>
        )}
        <dt className="payment-summary-total">Total</dt>
        <dd className="payment-summary-total">{formatChf(totalCents)} CHF</dd>
      </dl>

      {paymentMethodLocked ? (
        <dl className="payment-summary">
          <dt>Zahlart</dt>
          <dd>{paymentLabel(paymentMethod, terminal)}</dd>
        </dl>
      ) : (
        <div className="payment-method-field">
          <FormField label="Zahlart" htmlFor="payment-method">
            <Select
              id="payment-method"
              value={paymentMethod}
              onValueChange={(value) => {
                setPaymentMethod(value as PaymentMethod);
                resetDenominations();
              }}
              options={paymentChoices(paymentMethods, terminal).map((c) => ({ value: c.method, label: c.label }))}
            />
          </FormField>
        </div>
      )}

      {paymentMethod === "Cash" && (
        <div className="cash-panel">
          <div className="denomination-grid">
            {DENOMINATIONS.map((d) => (
              <Button
                key={d.cents}
                type="button"
                variant="secondary"
                onClick={() => addDenomination(d.cents)}
              >
                {d.label}
                {tenderedCounts[d.cents] ? ` ×${tenderedCounts[d.cents]}` : ""}
              </Button>
            ))}
          </div>
          <div className="cash-manual-row">
            <FormField label="Gegeben (CHF)" htmlFor="cash-given">
              <Input
                id="cash-given"
                type="text"
                inputMode="decimal"
                value={cashInput}
                onChange={(e) => setManualCash(e.target.value)}
                placeholder="0.00"
              />
            </FormField>
            <Button type="button" variant="secondary" onClick={() => setManualCash(centsToInput(totalCents))}>
              Passend
            </Button>
            <Button type="button" variant="secondary" onClick={resetDenominations}>
              Zurücksetzen
            </Button>
          </div>

          {cashInvalid ? (
            <p className="field-error">Ungültiger Betrag, z.B. 50 oder 42.50</p>
          ) : cashInsufficient ? (
            <p className="field-error">
              Fehlbetrag: {formatChf(totalCents - tenderedCents)} CHF
            </p>
          ) : (
            <div className="change-breakdown">
              <p>Wechselgeld: {formatChf(changeCents)} CHF</p>
              {changeBreakdown.length > 0 && (
                <ul>
                  {changeBreakdown.map((entry) => (
                    <li key={entry.denomination.cents}>
                      {entry.count}× {entry.denomination.label}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {onPickupNumberChange && (
        <FormField label="Abholnummer (optional)" htmlFor="pickup-number">
          <Input
            id="pickup-number"
            value={pickupNumber ?? ""}
            onChange={(e) => onPickupNumberChange(e.target.value)}
            placeholder="z.B. 42"
          />
        </FormField>
      )}

      {errorMessage && <p className="field-error">{errorMessage}</p>}

      <div className="form-actions">
        <Button type="button" disabled={submitting || blocked || cashInsufficient || discountError !== null} onClick={startReview}>
          {confirmLabel}
        </Button>
        {onBack && (
          <Button type="button" variant="secondary" disabled={submitting} onClick={onBack}>
            Zurück zum Warenkorb
          </Button>
        )}
        {onProductionSheet && (
          <Button type="button" variant="secondary" onClick={onProductionSheet}>
            Produktionsschein
          </Button>
        )}
        {onCancel && (
          <Button type="button" variant="secondary" disabled={submitting} onClick={onCancel}>
            {cancelLabel}
          </Button>
        )}
      </div>
    </div>
  );
}
