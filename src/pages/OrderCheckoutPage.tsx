import { useNavigate, useParams } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "../components/atoms/Button";
import { PageHeader } from "../components/molecules/PageHeader";
import { OrderItemsTable } from "../components/organisms/OrderItemsTable";
import { PaymentPanel } from "../components/organisms/PaymentPanel";
import type { PaymentConfirmDetails } from "../components/organisms/PaymentPanel";
import { Receipt } from "../components/templates/Receipt";
import { useCompanyProfileQuery } from "../hooks/useCompanyProfile";
import { useCompleteCustomerOrder, useCustomerOrderQuery } from "../hooks/useCustomerOrders";
import { useReceiptPreviewQuery, useSaleReceiptPrinter } from "../hooks/useReceiptPrinter";
import { useReceiptPaperSizeQuery } from "../hooks/useSettings";
import { lineFromOrderItem, saleDiscountDraft, toDiscountableLines } from "../lib/customerOrders";
import type { SaleDiscountDraft } from "../lib/money/discount";
import { customerLabel } from "../types/customer";
import { formatOrderNumber } from "../types/customerOrder";
import { CHECKOUT_PAYMENT_METHODS, formatReceiptNumber, paidAtCheckout } from "../types/sale";
import type { SaleWithItems } from "../types/sale";

/**
 * Completes an order at the checkout: payment as for a sale, then the
 * receipt. Nothing to cancel here: changing or deleting an order happens in
 * the order itself.
 */
export function OrderCheckoutPage() {
  const navigate = useNavigate();
  const { orderId } = useParams({ from: "/orders/$orderId/checkout" });
  const { data: order, error } = useCustomerOrderQuery(Number(orderId));
  const { data: company } = useCompanyProfileQuery();
  const { data: paperSize } = useReceiptPaperSizeQuery();
  const completeOrder = useCompleteCustomerOrder();
  const receiptPrinter = useSaleReceiptPrinter();

  const [completedSale, setCompletedSale] = useState<SaleWithItems | null>(null);
  const receiptPreview = useReceiptPreviewQuery(completedSale);
  // The discount can still be adjusted here; the order itself keeps its own.
  const [discountDraft, setDiscountDraft] = useState<SaleDiscountDraft | null>(null);

  const title = `Kasse – Auftrag ${formatOrderNumber(Number(orderId))}`;

  if (completedSale) {
    return (
      <section>
        <PageHeader title={title} />
        <Receipt
          sale={completedSale}
          company={company}
          paperSize={paperSize ?? "A4"}
          printAutomatically={receiptPrinter.printAutomatically}
          onNewSale={() => void navigate({ to: "/" })}
          receiptPrinter={
            receiptPrinter.enabled
              ? {
                  onPrint: (copy) => receiptPrinter.print(completedSale, copy),
                  printing: receiptPrinter.printing,
                  printed: receiptPrinter.printed(completedSale.sale.id),
                  error: receiptPrinter.printError ?? receiptPrinter.drawerError,
                  preview: receiptPreview.data,
                  previewError: receiptPreview.error?.message ?? null,
                }
              : undefined
          }
        />
      </section>
    );
  }

  if (error) {
    return (
      <section>
        <PageHeader title={title} />
        <p className="field-error">{error.message}</p>
      </section>
    );
  }
  if (!order) return <p>Wird geladen...</p>;

  if (order.saleId !== null) {
    return (
      <section>
        <PageHeader title={title} />
        <p>Dieser Auftrag ist bereits abgerechnet (Beleg-Nr. {formatReceiptNumber(order.saleId)}).</p>
      </section>
    );
  }

  const lines = order.items.map(lineFromOrderItem);
  const draft = discountDraft ?? saleDiscountDraft(order.discount);

  function handleConfirm(details: PaymentConfirmDetails) {
    if (!order) return;
    completeOrder.mutate(
      {
        orderId: order.id,
        paymentMethod: details.paymentMethod,
        cashGivenCents: details.cashGivenCents,
        discount: details.discount,
      },
      {
        onSuccess: (result) => setCompletedSale(result.sale),
      },
    );
  }

  return (
    <section>
      <PageHeader
        title={title}
        action={
          <Button
            variant="secondary"
            disabled={completeOrder.isPending}
            onClick={() => void navigate({ to: "/orders/$orderId", params: { orderId } })}
          >
            Zurück zum Auftrag
          </Button>
        }
      />
      <p className="order-meta">
        Kunde: <strong>{customerLabel(order.customerName, order.customerCompany)}</strong>
      </p>
      {receiptPrinter.drawerError && <p className="field-error">{receiptPrinter.drawerError}</p>}
      <OrderItemsTable lines={lines} />
      <div style={{ marginTop: 24 }}>
        <PaymentPanel
          lines={toDiscountableLines(lines)}
          discountDraft={draft}
          onDiscountDraftChange={setDiscountDraft}
          paymentMethods={CHECKOUT_PAYMENT_METHODS}
          initialPaymentMethod={paidAtCheckout(order.paymentMethod) ? order.paymentMethod : "Cash"}
          confirmLabel="Auftrag abrechnen"
          submitting={completeOrder.isPending}
          errorMessage={completeOrder.error?.message}
          onConfirm={handleConfirm}
          onReviewChange={(details) => {
            completeOrder.reset();
            if (details) receiptPrinter.onPaymentReview(details.paymentMethod);
          }}
        />
      </div>
    </section>
  );
}
