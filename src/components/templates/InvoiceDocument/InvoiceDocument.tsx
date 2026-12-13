import { DocumentMeta } from "../../molecules/DocumentMeta";
import { DocumentItemsTable, DocumentTotals } from "../../organisms/DocumentItems";
import type { DocumentItem } from "../../organisms/DocumentItems";
import { DocumentLetterhead } from "../../organisms/DocumentLetterhead";
import { QrBillPaymentPart } from "../../organisms/QrBillPaymentPart";
import { PagedDocument } from "../PagedDocument";
import { formatDate } from "../../../lib/customerOrders";
import {
  byAddressForm,
  closingLines,
  customerSalutation,
  lineDiscountNote,
  saleDiscountLabel,
  vatLabel,
} from "../../../lib/saleText";
import type { CompanyProfile } from "../../../types/companyProfile";
import { formatCustomerNumber } from "../../../types/customer";
import { formatOrderNumber } from "../../../types/customerOrder";
import { formatInvoiceNumber } from "../../../types/invoice";
import type { InvoiceDetail } from "../../../types/invoice";

export interface InvoiceDocumentProps {
  detail: InvoiceDetail;
  company: CompanyProfile;
  /** Called once fonts and images are loaded and the pages are final. */
  onReady?: () => void;
}

/**
 * The invoice on A4 pages, with the QR payment part at the bottom of the
 * last page - or on a page of its own if there is no room left. The header
 * is kept short so that a few items still fit with the payment part on the
 * first page. The stored PDF is printed from this.
 */
export function InvoiceDocument({ detail, company, onReady }: InvoiceDocumentProps) {
  const { invoice, customer, sale, payment } = detail;
  const { sale: header, items } = sale;
  const closing = closingLines(company, customer.addressForm);
  const number = formatInvoiceNumber(invoice.id);

  const documentItems: DocumentItem[] = items.map((item) => ({
    name: item.articleName,
    code: item.articleCode,
    internalNumber: item.articleInternalNumber,
    note: item.note,
    discountNote: lineDiscountNote(item),
    quantity: item.quantity,
    unitPriceCents: item.unitPriceCents,
    amountCents: item.lineTotalCents,
  }));

  const firstHeader = (
    <>
      <DocumentLetterhead company={company} customer={customer} />

      <h1 className="invoice-title">Rechnung</h1>
      <DocumentMeta
        lines={[
          [
            ["Rechnungs-Nr.", number],
            ["Datum", formatDate(invoice.createdAt)],
          ],
          [
            ["Auftrag", formatOrderNumber(detail.orderId)],
            ["Kunden-Nr.", formatCustomerNumber(customer.id)],
          ],
          [["Zahlbar bis", formatDate(invoice.dueDate)]],
        ]}
      />

      <p>{customerSalutation(customer)}</p>
      <p>
        {byAddressForm(
          customer.addressForm,
          "Vielen Dank für Ihren Auftrag. Wir stellen Ihnen folgende Positionen in Rechnung:",
          "Vielen Dank für Deinen Auftrag. Wir stellen Dir folgende Positionen in Rechnung:",
        )}
      </p>
    </>
  );

  const tail = (
    <>
      <DocumentTotals
        subtotalCents={header.subtotalCents}
        discountLabel={saleDiscountLabel(header)}
        discountCents={header.discountCents}
        totalCents={header.totalCents}
        vatLabel={vatLabel(header)}
        vatCents={header.vatCents}
      />
      {detail.orderNote && <p className="document-note">{detail.orderNote}</p>}
      <p>
        {byAddressForm(customer.addressForm, "Bitte überweisen Sie", "Bitte überweise")} den Betrag bis am{" "}
        {formatDate(invoice.dueDate)} mit dem QR-Zahlteil.
      </p>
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
      continuationLabel={`${company.name} · Rechnung ${number}`}
      footerLabel={`Rechnung ${number}`}
      rowCount={documentItems.length}
      renderTable={(rowIndexes, measuring) => (
        <DocumentItemsTable items={documentItems} rowIndexes={rowIndexes} measuring={measuring} />
      )}
      tail={tail}
      payment={payment ? <QrBillPaymentPart payment={payment} /> : null}
      layoutDeps={[detail, company]}
      onReady={onReady}
    />
  );
}
