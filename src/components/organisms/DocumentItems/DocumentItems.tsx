import { formatArticleCode } from "../../../lib/articleCode";
import { formatChf, formatItemPrice } from "../../../lib/money/change";

/** A line of an invoice or an order confirmation. */
export interface DocumentItem {
  name: string;
  code: string;
  internalNumber: string | null;
  note: string | null;
  /** Why it costs less than its regular price, e.g. "Aktion −20 % · statt 25.00". */
  discountNote: string | null;
  quantity: number;
  unitPriceCents: number;
  amountCents: number;
}

export interface DocumentItemsTableProps {
  items: DocumentItem[];
  /** Indexes of the rows on this page. */
  rowIndexes: number[];
  /** In the hidden copy the pages are measured from: the rows are marked. */
  measuring: boolean;
}

/** The items of an invoice or order confirmation, or the part of them on one page. */
export function DocumentItemsTable({ items, rowIndexes, measuring }: DocumentItemsTableProps) {
  return (
    <table className="invoice-items">
      {/* Fixed widths, so rows wrap the same in the measured copy and on every page. */}
      <colgroup>
        <col className="invoice-col-position" />
        <col />
        <col className="invoice-col-quantity" />
        <col className="invoice-col-price" />
        <col className="invoice-col-amount" />
      </colgroup>
      <thead>
        <tr>
          <th>Pos.</th>
          <th>Artikel</th>
          <th className="invoice-num">Menge</th>
          <th className="invoice-num">Preis</th>
          <th className="invoice-num">Betrag CHF</th>
        </tr>
      </thead>
      <tbody>
        {rowIndexes.map((index) => {
          const item = items[index];
          return (
            <tr key={index} data-measure={measuring ? "row" : undefined}>
              <td>{index + 1}</td>
              <td>
                <span className="invoice-item-name">{item.name}</span>
                <span className="invoice-item-detail">
                  {formatArticleCode(item.code)}
                  {item.internalNumber && ` / ${item.internalNumber}`}
                </span>
                {item.note && <span className="invoice-item-detail">{item.note}</span>}
                {item.discountNote && <span className="invoice-item-detail">{item.discountNote}</span>}
              </td>
              <td className="invoice-num">{item.quantity}</td>
              <td className="invoice-num">{formatItemPrice(item.unitPriceCents)}</td>
              <td className="invoice-num">{formatItemPrice(item.amountCents)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** What is made or delivered: an item without its price. */
export type GoodsItem = Pick<DocumentItem, "name" | "code" | "internalNumber" | "note" | "quantity">;

export interface DocumentGoodsTableProps {
  items: GoodsItem[];
  /** Indexes of the rows on this page. */
  rowIndexes: number[];
  /** In the hidden copy the pages are measured from: the rows are marked. */
  measuring: boolean;
  /** Larger text and notes as prominent as the names, to work from. */
  large?: boolean;
}

/** The items of a delivery note or production sheet, or the part of them on one page. */
export function DocumentGoodsTable({ items, rowIndexes, measuring, large = false }: DocumentGoodsTableProps) {
  return (
    <table className={large ? "invoice-items invoice-items-large" : "invoice-items"}>
      <colgroup>
        <col className="invoice-col-position" />
        <col />
        <col className="invoice-col-quantity" />
      </colgroup>
      <thead>
        <tr>
          <th>Pos.</th>
          <th>Artikel</th>
          <th className="invoice-num">Menge</th>
        </tr>
      </thead>
      <tbody>
        {rowIndexes.map((index) => {
          const item = items[index];
          return (
            <tr key={index} data-measure={measuring ? "row" : undefined}>
              <td>{index + 1}</td>
              <td>
                <span className="invoice-item-name">{item.name}</span>
                <span className="invoice-item-detail">
                  {formatArticleCode(item.code)}
                  {item.internalNumber && ` / ${item.internalNumber}`}
                </span>
                {item.note && <span className="invoice-item-detail invoice-item-note">{item.note}</span>}
              </td>
              <td className="invoice-num">{item.quantity}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export interface DocumentTotalsProps {
  subtotalCents: number;
  discountLabel: string;
  discountCents: number;
  totalCents: number;
  /** e.g. "inkl. 8.1 % MWST"; null without VAT. */
  vatLabel: string | null;
  vatCents: number | null;
}

/** Subtotal and discount (if any), total, and the VAT it contains. */
export function DocumentTotals({
  subtotalCents,
  discountLabel,
  discountCents,
  totalCents,
  vatLabel,
  vatCents,
}: DocumentTotalsProps) {
  return (
    <dl className="invoice-totals">
      {discountCents > 0 && (
        <>
          <dt>Zwischensumme</dt>
          <dd>{formatChf(subtotalCents)}</dd>
          <dt>{discountLabel}</dt>
          <dd>−{formatChf(discountCents)}</dd>
        </>
      )}
      <dt className="invoice-grand-total">Total CHF</dt>
      <dd className="invoice-grand-total">{formatChf(totalCents)}</dd>
      {vatLabel && (
        <>
          <dt className="invoice-vat">{vatLabel}</dt>
          <dd className="invoice-vat">{formatChf(vatCents ?? 0)}</dd>
        </>
      )}
    </dl>
  );
}
