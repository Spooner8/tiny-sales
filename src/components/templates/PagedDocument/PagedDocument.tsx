import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { paginateInvoice } from "../../../lib/invoiceLayout";
import type { InvoiceMeasurements, InvoicePageLayout } from "../../../lib/invoiceLayout";
import { documentAssetsLoaded } from "../../../lib/printPage";

export interface PagedDocumentProps {
  /** Everything on page 1 above the items: letterhead, title, numbers, salutation. */
  firstHeader: ReactNode;
  /** Shown at the top of the following pages, e.g. "Muster AG · Rechnung 00012". */
  continuationLabel: string;
  /** Shown at the foot of a page with its number, e.g. "Rechnung 00012". */
  footerLabel: string;
  rowCount: number;
  /** The items table with the rows of the given indexes. */
  renderTable: (rowIndexes: number[], measuring: boolean) => ReactNode;
  /** Totals, notes and closing, after the last row. */
  tail: ReactNode;
  /** The payment part at the bottom of the last page (or a page of its own); none for a confirmation. */
  payment?: ReactNode;
  /** Laid out anew whenever one of them changes, e.g. the document's data. */
  layoutDeps: unknown[];
  /** Called once fonts and images are loaded and the pages are final. */
  onReady?: () => void;
}

const MM_PER_PX = 25.4 / 96;

function heightMm(element: Element | null): number {
  return element ? element.getBoundingClientRect().height * MM_PER_PX : 0;
}

function measure(root: HTMLElement): InvoiceMeasurements {
  const block = (name: string) => root.querySelector(`[data-measure="${name}"]`);
  const rows = Array.from(root.querySelectorAll('[data-measure="row"]')).map(heightMm);
  return {
    firstHeader: heightMm(block("first")),
    continuationHeader: heightMm(block("continuation")),
    tableOverhead: heightMm(block("table")) - rows.reduce((sum, h) => sum + h, 0),
    rows,
    tail: heightMm(block("tail")),
  };
}

/**
 * A letter on A4 pages: items split over as many pages as needed, the
 * payment part (if any) at the bottom of the last page or on a page of its
 * own. The blocks are measured in a hidden copy first and then split into
 * pages, so the printed pages match the ones shown.
 */
export function PagedDocument({
  firstHeader,
  continuationLabel,
  footerLabel,
  rowCount,
  renderTable,
  tail,
  payment,
  layoutDeps,
  onReady,
}: PagedDocumentProps) {
  const measureRef = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<InvoicePageLayout[] | null>(null);
  const [ready, setReady] = useState(false);
  const withPayment = Boolean(payment);

  // Before the first paint, and again once fonts and the logo have loaded
  // and may have changed the heights.
  useLayoutEffect(() => {
    if (measureRef.current) setPages(paginateInvoice(measure(measureRef.current), withPayment));
  }, [...layoutDeps, withPayment]);

  useEffect(() => {
    let cancelled = false;
    const root = measureRef.current;
    if (!root) return;
    void documentAssetsLoaded(root).then(() => {
      if (cancelled) return;
      setPages(paginateInvoice(measure(root), withPayment));
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [...layoutDeps, withPayment]);

  useEffect(() => {
    if (ready) onReady?.();
  }, [ready]);

  const pageCount = pages?.length ?? 1;
  const continuationHeader = <div className="invoice-continuation">{continuationLabel}</div>;
  const allRows = Array.from({ length: rowCount }, (_, index) => index);

  return (
    <div className="invoice-document">
      <div className="invoice-measure no-print" ref={measureRef} aria-hidden="true">
        <div className="invoice-block" data-measure="first">
          {firstHeader}
        </div>
        <div className="invoice-block" data-measure="continuation">
          {continuationHeader}
        </div>
        <div className="invoice-block" data-measure="table">
          {renderTable(allRows, true)}
        </div>
        <div className="invoice-block" data-measure="tail">
          {tail}
        </div>
      </div>

      {pages?.map((page, pageIndex) => (
        <section key={pageIndex} className="invoice-page">
          <div className="invoice-block">{page.first ? firstHeader : continuationHeader}</div>
          {page.rows.length > 0 && <div className="invoice-block">{renderTable(page.rows, false)}</div>}
          {page.tail && <div className="invoice-block">{tail}</div>}
          {page.payment && payment}
          {/* In the bottom margin, so it takes no room from the content; the
              payment part fills the bottom of its page. */}
          {pageCount > 1 && !page.payment && (
            <footer className="invoice-page-footer">
              {footerLabel} · Seite {pageIndex + 1} von {pageCount}
            </footer>
          )}
        </section>
      ))}
    </div>
  );
}
