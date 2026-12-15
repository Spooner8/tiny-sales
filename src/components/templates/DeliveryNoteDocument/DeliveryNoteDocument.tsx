import { DocumentMeta } from "../../molecules/DocumentMeta";
import { DocumentGoodsTable } from "../../organisms/DocumentItems";
import { DocumentLetterhead } from "../../organisms/DocumentLetterhead";
import { PagedDocument } from "../PagedDocument";
import { formatDate, todayIso } from "../../../lib/customerOrders";
import type { DeliveryNote } from "../../../lib/deliveryNote";
import { closingLines } from "../../../lib/saleText";
import type { CompanyProfile } from "../../../types/companyProfile";
import { formatCustomerNumber } from "../../../types/customer";

export interface DeliveryNoteDocumentProps {
  note: DeliveryNote;
  company: CompanyProfile;
  /** Called once fonts and images are loaded and the pages are final. */
  onReady?: () => void;
}

/** The delivery note on A4 pages, laid out like the order confirmation but without prices. */
export function DeliveryNoteDocument({ note, company, onReady }: DeliveryNoteDocumentProps) {
  const { customer, items } = note;
  const closing = closingLines(company, customer ? customer.addressForm : company.checkoutAddressForm);
  const [referenceLabel, referenceNumber] = note.reference;
  const secondLine: [string, string][] = [];
  if (customer) secondLine.push(["Kunden-Nr.", formatCustomerNumber(customer.id)]);
  if (note.orderNumber) secondLine.push(["Auftrag", note.orderNumber]);

  const firstHeader = (
    <>
      <DocumentLetterhead company={company} customer={customer} />

      <h1 className="invoice-title">Lieferschein</h1>
      <DocumentMeta
        lines={[
          [
            [referenceLabel, referenceNumber],
            // Printed when the goods leave, whenever the order was taken.
            ["Datum", formatDate(todayIso())],
          ],
          ...(secondLine.length > 0 ? [secondLine] : []),
        ]}
      />
    </>
  );

  const tail = (
    <>
      {note.note && <p className="document-note">{note.note}</p>}
      {(closing.thanks || closing.signature) && (
        <p className="invoice-closing">
          {closing.thanks && <span>{closing.thanks}</span>}
          {closing.signature && <strong>{closing.signature}</strong>}
        </p>
      )}
    </>
  );

  const label = `Lieferschein zu ${referenceLabel} ${referenceNumber}`;
  return (
    <PagedDocument
      firstHeader={firstHeader}
      continuationLabel={`${company.name} · ${label}`}
      footerLabel={label}
      rowCount={items.length}
      renderTable={(rowIndexes, measuring) => (
        <DocumentGoodsTable items={items} rowIndexes={rowIndexes} measuring={measuring} />
      )}
      tail={tail}
      // By content: the note is put together anew on every render.
      layoutDeps={[JSON.stringify(note), company]}
      onReady={onReady}
    />
  );
}
