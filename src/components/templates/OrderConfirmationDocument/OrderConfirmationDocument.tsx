import { DocumentMeta } from "../../molecules/DocumentMeta";
import { DocumentItemsTable, DocumentTotals } from "../../organisms/DocumentItems";
import type { DocumentItem } from "../../organisms/DocumentItems";
import { DocumentLetterhead } from "../../organisms/DocumentLetterhead";
import { PagedDocument } from "../PagedDocument";
import { formatDate } from "../../../lib/customerOrders";
import {
  byAddressForm,
  closingLines,
  customerSalutation,
  lineDiscountNote,
  orderDiscountLabel,
  vatRateLabel,
} from "../../../lib/saleText";
import type { CompanyProfile } from "../../../types/companyProfile";
import { formatCustomerNumber } from "../../../types/customer";
import { formatOrderNumber } from "../../../types/customerOrder";
import type { OrderConfirmation } from "../../../types/customerOrder";
import { PAYMENT_METHOD_LABELS } from "../../../types/sale";

export interface OrderConfirmationDocumentProps {
  confirmation: OrderConfirmation;
  company: CompanyProfile;
  /** Called once fonts and images are loaded and the pages are final. */
  onReady?: () => void;
}

/**
 * The order confirmation on A4 pages, laid out like the invoice but without
 * a payment part. Shows the order as it is when opened.
 */
export function OrderConfirmationDocument({ confirmation, company, onReady }: OrderConfirmationDocumentProps) {
  const { order, customer } = confirmation;
  const closing = closingLines(company, customer.addressForm);
  const number = formatOrderNumber(order.id);

  const documentItems: DocumentItem[] = order.items.map((item) => ({
    name: item.articleName,
    code: item.articleCode,
    internalNumber: item.articleInternalNumber,
    note: item.note,
    discountNote: lineDiscountNote({
      unitPriceCents: item.unitPriceCents,
      listPriceCents: item.listPriceCents,
      lineDiscountKind: item.discount?.kind ?? null,
      lineDiscountValue: item.discount?.value ?? null,
      articleDiscountPercent: item.articleDiscountPercent,
    }),
    quantity: item.quantity,
    unitPriceCents: item.unitPriceCents,
    amountCents: item.unitPriceCents * item.quantity,
  }));

  const firstHeader = (
    <>
      <DocumentLetterhead company={company} customer={customer} />

      <h1 className="invoice-title">Auftragsbestätigung</h1>
      <DocumentMeta
        lines={[
          [
            ["Auftrag", number],
            ["Datum", formatDate(order.createdAt)],
          ],
          [
            ["Kunden-Nr.", formatCustomerNumber(customer.id)],
            ["Zahlart", PAYMENT_METHOD_LABELS[order.paymentMethod]],
          ],
        ]}
      />

      <p>{customerSalutation(customer)}</p>
      <p>
        {byAddressForm(
          customer.addressForm,
          "Vielen Dank für Ihren Auftrag. Wir bestätigen Ihnen folgende Positionen:",
          "Vielen Dank für Deinen Auftrag. Wir bestätigen Dir folgende Positionen:",
        )}
      </p>
    </>
  );

  const tail = (
    <>
      <DocumentTotals
        subtotalCents={order.subtotalCents}
        discountLabel={orderDiscountLabel(order.discount)}
        discountCents={order.discountCents}
        totalCents={order.totalCents}
        vatLabel={vatRateLabel(confirmation.vatRatePercent)}
        vatCents={confirmation.vatCents}
      />
      {order.note && <p className="document-note">{order.note}</p>}
      {(closing.thanks || closing.signature) && (
        <p className="invoice-closing">
          {closing.thanks && <span>{closing.thanks}</span>}
          {closing.signature && <strong>{closing.signature}</strong>}
        </p>
      )}
    </>
  );

  return (
    <PagedDocument
      firstHeader={firstHeader}
      continuationLabel={`${company.name} · Auftragsbestätigung ${number}`}
      footerLabel={`Auftragsbestätigung ${number}`}
      rowCount={documentItems.length}
      renderTable={(rowIndexes, measuring) => (
        <DocumentItemsTable items={documentItems} rowIndexes={rowIndexes} measuring={measuring} />
      )}
      tail={tail}
      layoutDeps={[confirmation, company]}
      onReady={onReady}
    />
  );
}
