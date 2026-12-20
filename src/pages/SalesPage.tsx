import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { DatePicker } from "../components/molecules/DatePicker";
import { Modal } from "../components/molecules/Modal";
import { PageHeader } from "../components/molecules/PageHeader";
import { CustomerForm } from "../components/organisms/CustomerForm";
import { OpenCardRefunds } from "../components/organisms/OpenCardRefunds";
import { SaleCustomerPanel } from "../components/organisms/SaleCustomerPanel";
import { SaleReturnPanel } from "../components/organisms/SaleReturnPanel";
import { SalesTable } from "../components/organisms/SalesTable";
import { DeliveryNoteDocument } from "../components/templates/DeliveryNoteDocument";
import { DocumentView } from "../components/templates/DocumentView";
import { ProductionSheetDocument } from "../components/templates/ProductionSheetDocument";
import { Button } from "../components/atoms/Button";
import { useCompanyProfileQuery } from "../hooks/useCompanyProfile";
import { useCreateCustomer, useCustomersQuery } from "../hooks/useCustomers";
import { useSaleReceiptPrinter } from "../hooks/useReceiptPrinter";
import {
  useCreateSaleReturn,
  useSaleDeliveryNoteQuery,
  useSaleQuery,
  useSaleReturnsQuery,
  useSalesQuery,
  useSetSaleCustomer,
} from "../hooks/useSale";
import { refundAtProvider } from "../lib/cardRefund";
import { saleDeliveryNote } from "../lib/deliveryNote";
import { saleProductionSheet } from "../lib/productionSheet";
import { customerLabel } from "../types/customer";
import { formatOrderNumber } from "../types/customerOrder";
import { formatInvoiceNumber } from "../types/invoice";
import { formatReceiptNumber } from "../types/sale";
import { useHelpTopic } from "../components/organisms/HelpDialog";
import { RETURNS_TOPIC } from "../lib/help/topics";

function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString().slice(0, 10);
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function SalesPage() {
  const [from, setFrom] = useState(isoDaysAgo(30));
  const [to, setTo] = useState(todayIso());
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const { data: entries, isLoading } = useSalesQuery(from, to);
  // The details of a sale are where returns are booked.
  useHelpTopic(selectedId !== null ? RETURNS_TOPIC : null);
  const { data: saleDetail } = useSaleQuery(selectedId);
  const { data: returns } = useSaleReturnsQuery(selectedId);
  const queryClient = useQueryClient();
  const createReturn = useCreateSaleReturn();
  const { data: customers } = useCustomersQuery();
  const setCustomer = useSetSaleCustomer();
  const createCustomer = useCreateCustomer();
  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const receiptPrinter = useSaleReceiptPrinter();
  // Shown in place of the list, which stays as it is (dates, filters) with
  // the sale's details for the way back.
  const [shownDocument, setShownDocument] = useState<"productionSheet" | "deliveryNote" | null>(null);
  const deliveryNote = useSaleDeliveryNoteQuery(shownDocument === "deliveryNote" ? selectedId : null);
  const { data: company } = useCompanyProfileQuery();

  function showDetails(saleId: number | null) {
    setSelectedId(saleId);
    createReturn.reset();
    setCustomer.reset();
    receiptPrinter.resetErrors();
  }

  return (
    <>
      {shownDocument === "productionSheet" && saleDetail && (
        <DocumentView title="Produktionsschein" backLabel="Zurück zum Verkauf" onBack={() => setShownDocument(null)}>
          {(onReady) => <ProductionSheetDocument sheet={saleProductionSheet(saleDetail)} onReady={onReady} />}
        </DocumentView>
      )}
      {shownDocument === "deliveryNote" && selectedId !== null && (
        <DocumentView
          title={`Lieferschein zu Beleg-Nr. ${formatReceiptNumber(selectedId)}`}
          backLabel="Zurück zum Verkauf"
          onBack={() => setShownDocument(null)}
          error={deliveryNote.error?.message}
        >
          {(onReady) =>
            deliveryNote.data && company ? (
              <DeliveryNoteDocument
                note={saleDeliveryNote(deliveryNote.data)}
                company={company}
                onReady={onReady}
              />
            ) : null
          }
        </DocumentView>
      )}
      <section hidden={shownDocument !== null}>
        <PageHeader title="Verkäufe" />

        {/* Refunds to cards still to do: here, where the returns are made. */}
        <OpenCardRefunds />

        {isLoading && <p>Wird geladen...</p>}

        {/* Always rendered: the date range lives in its toolbar and must stay
            usable while a new range is loading. */}
        <SalesTable
          entries={entries ?? []}
          selectedId={selectedId}
          onSelect={showDetails}
          toolbar={
            <div className="toolbar-date-range">
              <label htmlFor="sales-from">Von</label>
              <DatePicker id="sales-from" value={from} onValueChange={setFrom} />
              <label htmlFor="sales-to">Bis</label>
              <DatePicker id="sales-to" value={to} onValueChange={setTo} />
            </div>
          }
        />

        {/* Over the list, so it shows wherever the row is and closes with X or Escape. */}
        <Modal
          open={selectedId !== null && shownDocument === null}
          title={selectedId !== null ? `Beleg-Nr. ${formatReceiptNumber(selectedId)}` : ""}
          onClose={() => showDetails(null)}
          size="lg"
        >
          {!saleDetail || !returns ? (
            <p>Wird geladen...</p>
          ) : (
            <>
              <div className="form-actions">
                {receiptPrinter.enabled && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => receiptPrinter.print(saleDetail, true)}
                    disabled={receiptPrinter.printing}
                  >
                    {receiptPrinter.printing ? "Wird gedruckt..." : "Kopie auf Bondrucker drucken"}
                  </Button>
                )}
                <Button type="button" variant="secondary" onClick={() => setShownDocument("productionSheet")}>
                  Produktionsschein
                </Button>
                <Button type="button" variant="secondary" onClick={() => setShownDocument("deliveryNote")}>
                  Lieferschein
                </Button>
              </div>
              {saleDetail.sale.label && <p className="sale-order-links">Bezeichnung: {saleDetail.sale.label}</p>}
              {(receiptPrinter.printError ?? receiptPrinter.drawerError) && (
                <p className="field-error">{receiptPrinter.printError ?? receiptPrinter.drawerError}</p>
              )}
              {saleDetail.sale.customerOrderId !== null && (
                <p className="sale-order-links">
                  {customerLabel(saleDetail.sale.customerName ?? "", saleDetail.sale.customerCompany)} ·{" "}
                  <Link to="/orders/$orderId" params={{ orderId: String(saleDetail.sale.customerOrderId) }}>
                    Auftrag {formatOrderNumber(saleDetail.sale.customerOrderId)}
                  </Link>
                  {saleDetail.sale.invoiceId !== null && (
                    <>
                      {" · "}
                      <Link to="/invoices/$invoiceId" params={{ invoiceId: String(saleDetail.sale.invoiceId) }}>
                        Rechnung {formatInvoiceNumber(saleDetail.sale.invoiceId)} ({saleDetail.sale.invoicePaidOn ? "bezahlt" : "offen"})
                      </Link>
                    </>
                  )}
                </p>
              )}
              {saleDetail.sale.customerOrderId === null && (
                <SaleCustomerPanel
                  // A new panel when the customer changed, which closes the search.
                  key={`${saleDetail.sale.id}-${saleDetail.sale.customerName}`}
                  sale={saleDetail.sale}
                  customers={(customers ?? []).filter((c) => c.active)}
                  busy={setCustomer.isPending}
                  errorMessage={setCustomer.error?.message}
                  onAssign={(customerId) => setCustomer.mutate({ id: saleDetail.sale.id, customerId })}
                  onCreateNew={() => setCreatingCustomer(true)}
                />
              )}
              <SaleReturnPanel
                // A new panel per sale, so no input of the previous one is kept.
                key={saleDetail.sale.id}
                sale={saleDetail}
                existingReturns={returns}
                submitting={createReturn.isPending}
                errorMessage={createReturn.error?.message}
                onSubmit={({ items, refundMethod }) => {
                  createReturn.mutate(
                    { saleId: saleDetail.sale.id, refundMethod, items },
                    {
                      onSuccess: (booked) => {
                        receiptPrinter.afterRefund(refundMethod);
                        void refundAtProvider(saleDetail.sale, booked.return).then(() =>
                          queryClient.invalidateQueries({ queryKey: ["cardTerminal", "refunds"] }),
                        );
                      },
                    },
                  );
                }}
              />
              {/* Nested, so it stays usable above the details and Escape closes only this one. */}
              <Modal open={creatingCustomer} title="Neuer Kunde" onClose={() => setCreatingCustomer(false)} size="lg">
                {creatingCustomer && (
                  <CustomerForm
                    customers={customers ?? []}
                    submitting={createCustomer.isPending}
                    errorMessage={createCustomer.error?.message}
                    onCancel={() => setCreatingCustomer(false)}
                    onSubmit={({ active: _active, ...fields }) => {
                      createCustomer
                        .mutateAsync(fields)
                        .then((customer) => {
                          setCreatingCustomer(false);
                          setCustomer.mutate({ id: saleDetail.sale.id, customerId: customer.id });
                        })
                        .catch(() => {});
                    }}
                  />
                )}
              </Modal>
            </>
          )}
        </Modal>
      </section>
    </>
  );
}
