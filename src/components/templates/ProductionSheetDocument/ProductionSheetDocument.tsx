import { DocumentMeta } from "../../molecules/DocumentMeta";
import { DocumentGoodsTable } from "../../organisms/DocumentItems";
import { PagedDocument } from "../PagedDocument";
import type { ProductionSheet } from "../../../lib/productionSheet";

export interface ProductionSheetDocumentProps {
  sheet: ProductionSheet;
  /** Called once fonts and images are loaded and the pages are final. */
  onReady?: () => void;
}

/**
 * What is to be made for a sale: its name and pickup number, large enough to
 * read from a distance, and the articles with their notes. For use in the
 * shop, so without letterhead and prices.
 */
export function ProductionSheetDocument({ sheet, onReady }: ProductionSheetDocumentProps) {
  const numbers: [string, string][] = [];
  if (sheet.receiptNumber) numbers.push(["Beleg-Nr.", sheet.receiptNumber]);
  if (sheet.orderNumber) numbers.push(["Auftrag", sheet.orderNumber]);
  const label = [
    "Produktionsschein",
    sheet.name,
    ...(sheet.pickupNumber ? [`Abholnummer ${sheet.pickupNumber}`] : []),
  ].join(" · ");

  const firstHeader = (
    <>
      <div className="production-sheet-head">
        <div>
          <h1 className="production-sheet-title">Produktionsschein</h1>
          <p className="production-sheet-name">{sheet.name}</p>
        </div>
        {sheet.pickupNumber && (
          <div className="production-sheet-pickup">
            <span>Abholnummer</span>
            <strong>{sheet.pickupNumber}</strong>
          </div>
        )}
      </div>
      <DocumentMeta lines={[[["Datum", sheet.date]], ...(numbers.length > 0 ? [numbers] : [])]} />
    </>
  );

  return (
    <PagedDocument
      firstHeader={firstHeader}
      continuationLabel={label}
      footerLabel={label}
      rowCount={sheet.items.length}
      renderTable={(rowIndexes, measuring) => (
        <DocumentGoodsTable items={sheet.items} rowIndexes={rowIndexes} measuring={measuring} large />
      )}
      tail={null}
      layoutDeps={[JSON.stringify(sheet)]}
      onReady={onReady}
    />
  );
}
