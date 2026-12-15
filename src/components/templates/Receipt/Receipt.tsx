import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "../../atoms/Button";
import { ReceiptSlip } from "../../molecules/ReceiptSlip";
import { formatArticleCode } from "../../../lib/articleCode";
import { formatChf, formatItemPrice } from "../../../lib/money/change";
import { applyPrintPageStyle, documentAssetsLoaded } from "../../../lib/printPage";
import { closingLines, formatSaleTimestamp, lineDiscountNote, saleDiscountLabel, vatLabel } from "../../../lib/saleText";
import { formatReceiptNumber, PAYMENT_METHOD_LABELS } from "../../../types/sale";
import { formatOrderNumber } from "../../../types/customerOrder";
import type { CompanyProfile } from "../../../types/companyProfile";
import type { ReceiptPreview } from "../../../types/receiptPrinter";
import type { SaleWithItems } from "../../../types/sale";
import type { ReceiptPaperSize } from "../../../types/settings";

export interface ReceiptProps {
  sale: SaleWithItems;
  /** Shop details for the header and footer (Einstellungen → Firma). */
  company: CompanyProfile | undefined;
  /** Paper of the Windows print dialog (Einstellungen → Belege & Rechnungen). */
  paperSize: ReceiptPaperSize;
  /** Print the receipt once as soon as it is shown. */
  printAutomatically: boolean;
  onNewSale: () => void;
  /** Shows the production sheet of the sale. */
  onProductionSheet: () => void;
  /** Set when receipts go to the receipt printer instead of the Windows print dialog. */
  receiptPrinter?: {
    onPrint: (copy: boolean) => void;
    printing: boolean;
    /** The receipt came out once already: further ones are copies. */
    printed: boolean;
    /** Why printing or opening the drawer failed; the sale is booked anyway. */
    error: string | null;
    /** The receipt as the receipt printer prints it, shown instead of the paper layout. */
    preview: ReceiptPreview | undefined;
    previewError: string | null;
  };
}

function applyPrintPageSize(size: ReceiptPaperSize) {
  const margin = size === "A4" ? "15mm" : "10mm";
  applyPrintPageStyle(`@page { size: ${size}; margin: ${margin}; }`);
}

export function Receipt({
  sale,
  company,
  paperSize,
  printAutomatically,
  onNewSale,
  onProductionSheet,
  receiptPrinter,
}: ReceiptProps) {
  const { sale: header, items } = sale;
  const hasDiscount = header.discountCents > 0;
  const receiptRef = useRef<HTMLElement>(null);
  // Through the print dialog it is unknown whether the paper came out:
  // having opened it once counts as printed.
  const [paperPrinted, setPaperPrinted] = useState(false);
  const [copy, setCopy] = useState(false);
  const printed = receiptPrinter ? receiptPrinter.printed : paperPrinted;
  // The checkout has no customer to ask: the settings say Sie or Du.
  const closing = company ? closingLines(company, company.checkoutAddressForm) : null;

  async function printOnPaper(asCopy: boolean) {
    // The page must say "Kopie" before the print dialog takes its picture.
    if (asCopy !== copy) flushSync(() => setCopy(asCopy));
    applyPrintPageSize(paperSize);
    if (receiptRef.current) await documentAssetsLoaded(receiptRef.current);
    window.print();
    setPaperPrinted(true);
  }

  function print(asCopy: boolean) {
    if (receiptPrinter) receiptPrinter.onPrint(asCopy);
    else void printOnPaper(asCopy);
  }

  // Once per receipt; the ref keeps StrictMode's second effect run from printing twice.
  const autoPrinted = useRef(false);
  useEffect(() => {
    if (!printAutomatically || autoPrinted.current) return;
    autoPrinted.current = true;
    print(false);
  }, []);

  return (
    <div>
      <div className="receipt-controls no-print">
        <Button
          type="button"
          variant={printed ? "secondary" : "primary"}
          onClick={() => print(printed)}
          disabled={receiptPrinter?.printing}
        >
          {receiptPrinter?.printing ? "Wird gedruckt..." : printed ? "Kopie drucken" : "Quittung drucken"}
        </Button>
        <Button type="button" variant="secondary" onClick={onProductionSheet}>
          Produktionsschein
        </Button>
        <Button type="button" variant={printed ? "primary" : "secondary"} onClick={onNewSale}>
          Neuer Verkauf
        </Button>
      </div>
      {receiptPrinter?.error && <p className="field-error receipt-printer-error no-print">{receiptPrinter.error}</p>}

      {receiptPrinter ? (
        <ReceiptPrinterView preview={receiptPrinter.preview} error={receiptPrinter.previewError} />
      ) : (
        <article ref={receiptRef} className={`receipt receipt-${paperSize.toLowerCase()}`}>
          {company && (company.logo || company.name) && (
            <header className="receipt-header">
              {company.logo && <img className="receipt-logo" src={company.logo} alt={company.name} />}
              <address className="receipt-company">
                {company.name && <strong>{company.name}</strong>}
                {company.street && <span>{company.street}</span>}
                {company.postalCity && <span>{company.postalCity}</span>}
                {company.phone && <span>{company.phone}</span>}
                {company.website && <span>{company.website}</span>}
                {company.vatNumber && <span>MWST-Nr. {company.vatNumber}</span>}
              </address>
            </header>
          )}

          <div className="receipt-meta">
            <h1>{copy ? "Quittung (Kopie)" : "Quittung"}</h1>
            <dl>
              <dt>Datum</dt>
              <dd>{formatSaleTimestamp(header.timestamp)}</dd>
              <dt>Beleg-Nr.</dt>
              <dd>{formatReceiptNumber(header.id)}</dd>
              {header.customerOrderId !== null && (
                <>
                  <dt>Auftrag</dt>
                  <dd>{formatOrderNumber(header.customerOrderId)}</dd>
                </>
              )}
              {header.customerName !== null && (
                <>
                  <dt>Kunde</dt>
                  <dd>
                    {/* A customer may be known by the company or the name only. */}
                    {[header.customerCompany, header.customerName].filter(Boolean).map((line, index) => (
                      <span key={index} className="receipt-customer-line">
                        {line}
                      </span>
                    ))}
                  </dd>
                </>
              )}
            </dl>
          </div>

          <table className="receipt-items">
            <thead>
              <tr>
                <th>Artikel</th>
                <th className="receipt-num">Menge</th>
                <th className="receipt-num">Preis</th>
                <th className="receipt-num">Summe</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, index) => (
                // Order lines can repeat an article, e.g. with different notes.
                <tr key={index}>
                  <td>
                    <span className="receipt-item-name">{item.articleName}</span>
                    <span className="receipt-item-code">
                      {formatArticleCode(item.articleCode)}
                      {item.articleInternalNumber && ` / ${item.articleInternalNumber}`}
                    </span>
                    {lineDiscountNote(item) && <span className="receipt-item-promo">{lineDiscountNote(item)}</span>}
                    {item.note && <span className="receipt-item-note">{item.note}</span>}
                  </td>
                  <td className="receipt-num">{item.quantity}</td>
                  <td className="receipt-num">{formatItemPrice(item.unitPriceCents)}</td>
                  <td className="receipt-num">{formatItemPrice(item.lineTotalCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <dl className="receipt-totals">
            {hasDiscount && (
              <>
                <dt>Zwischensumme</dt>
                <dd>{formatChf(header.subtotalCents)}</dd>
                <dt>{saleDiscountLabel(header)}</dt>
                <dd>−{formatChf(header.discountCents)}</dd>
              </>
            )}
            <dt className="receipt-grand-total">Total CHF</dt>
            <dd className="receipt-grand-total">{formatChf(header.totalCents)}</dd>
            {vatLabel(header) && (
              <>
                <dt className="receipt-vat">{vatLabel(header)}</dt>
                <dd className="receipt-vat">{formatChf(header.vatCents ?? 0)}</dd>
              </>
            )}
          </dl>

          <dl className="receipt-payment">
            <dt>Bezahlt mit</dt>
            <dd>{PAYMENT_METHOD_LABELS[header.paymentMethod]}</dd>
            {header.paymentMethod === "Cash" && (
              <>
                <dt>Gegeben</dt>
                <dd>{formatChf(header.cashGivenCents ?? 0)}</dd>
                <dt>Rückgeld</dt>
                <dd>{formatChf(header.changeCents ?? 0)}</dd>
              </>
            )}
          </dl>

          {header.pickupNumber && (
            <div className="receipt-pickup">
              <span>Abholnummer</span>
              <span className="receipt-pickup-number">{header.pickupNumber}</span>
            </div>
          )}

          {(closing?.thanks || closing?.signature) && (
            <footer className="receipt-footer">
              {closing.thanks && <p>{closing.thanks}</p>}
              {closing.signature && <p className="receipt-footer-signature">{closing.signature}</p>}
            </footer>
          )}
        </article>
      )}
    </div>
  );
}

function ReceiptPrinterView({ preview, error }: { preview: ReceiptPreview | undefined; error: string | null }) {
  if (error) return <p className="field-error">Vorschau nicht möglich: {error}</p>;
  if (!preview) return <p className="muted receipt-slip-loading">Vorschau wird erstellt...</p>;
  return <ReceiptSlip preview={preview} />;
}
