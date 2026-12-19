import { formatArticleCode } from "../articleCode";
import { formatChf, formatItemPrice } from "../money/change";
import { closingLines, formatSaleTimestamp, lineDiscountNote, saleDiscountLabel, vatLabel } from "../saleText";
import { logoImageLine } from "./logo";
import { DOTS_PER_CHARACTER, printsImages } from "../../types/receiptPrinter";
import { formatReceiptNumber, PAYMENT_METHOD_LABELS } from "../../types/sale";
import { formatOrderNumber } from "../../types/customerOrder";
import type { CompanyProfile } from "../../types/companyProfile";
import type { ReceiptDocument, ReceiptLine, ReceiptPrinterSettings } from "../../types/receiptPrinter";
import type { SaleWithItems } from "../../types/sale";

const text = (value: string, options: Omit<Extract<ReceiptLine, { kind: "text" }>, "kind" | "text"> = {}): ReceiptLine => ({
  kind: "text",
  text: value,
  ...options,
});

const columns = (left: string, right: string, options: { bold?: boolean; large?: boolean } = {}): ReceiptLine => ({
  kind: "columns",
  left,
  right,
  ...options,
});

/** The logo, if it is to be printed; a logo that can't be read is left out rather than failing the receipt. */
async function logoLines(company: CompanyProfile | undefined, settings: ReceiptPrinterSettings): Promise<ReceiptLine[]> {
  if (!company?.logo || !settings.printLogo || !printsImages(settings.protocol)) return [];
  // Two thirds of the paper width, as on the printed receipt.
  const maxWidth = Math.floor((settings.charactersPerLine * DOTS_PER_CHARACTER * 2) / 3);
  try {
    return [await logoImageLine(company.logo, maxWidth), { kind: "feed" }];
  } catch {
    return [];
  }
}

/**
 * The receipt of a sale for the receipt printer, with the same content as
 * the `Receipt` template; `copy` marks one printed again later.
 */
export async function saleReceiptDocument(
  { sale, items }: SaleWithItems,
  company: CompanyProfile | undefined,
  settings: ReceiptPrinterSettings,
  { copy = false }: { copy?: boolean } = {},
): Promise<ReceiptDocument> {
  const lines: ReceiptLine[] = await logoLines(company, settings);

  if (company) {
    if (company.name) lines.push(text(company.name, { align: "center", bold: true }));
    for (const detail of [company.street, company.postalCity, company.phone, company.website]) {
      if (detail) lines.push(text(detail, { align: "center" }));
    }
    if (company.vatNumber) lines.push(text(`MWST-Nr. ${company.vatNumber}`, { align: "center" }));
    if (company.name || company.street) lines.push({ kind: "feed" });
  }

  lines.push(text("Quittung", { align: "center", bold: true, large: true }));
  if (copy) lines.push(text("Kopie", { align: "center" }));
  lines.push({ kind: "feed" });
  lines.push(columns("Datum", formatSaleTimestamp(sale.timestamp)));
  lines.push(columns("Beleg-Nr.", formatReceiptNumber(sale.id)));
  if (sale.customerOrderId !== null) lines.push(columns("Auftrag", formatOrderNumber(sale.customerOrderId)));
  if (sale.customerName !== null) {
    lines.push(columns("Kunde", [sale.customerCompany, sale.customerName].filter(Boolean).join(", ")));
  }
  lines.push({ kind: "separator" });

  for (const item of items) {
    lines.push(text(item.articleName, { bold: true }));
    const code = formatArticleCode(item.articleCode) + (item.articleInternalNumber ? ` / ${item.articleInternalNumber}` : "");
    lines.push(text(`  ${code}`));
    const discountNote = lineDiscountNote(item);
    if (discountNote) lines.push(text(`  ${discountNote}`));
    if (item.note) for (const row of item.note.split(/\r?\n/)) lines.push(text(`  ${row}`));
    lines.push(
      columns(`  ${item.quantity} x ${formatItemPrice(item.unitPriceCents)}`, formatItemPrice(item.lineTotalCents)),
    );
  }
  lines.push({ kind: "separator" });

  if (sale.discountCents > 0) {
    lines.push(columns("Zwischensumme", formatChf(sale.subtotalCents)));
    lines.push(columns(saleDiscountLabel(sale), `-${formatChf(sale.discountCents)}`));
  }
  lines.push(columns("Total CHF", formatChf(sale.totalCents), { bold: true, large: true }));
  const vat = vatLabel(sale);
  if (vat) lines.push(columns(vat, formatChf(sale.vatCents ?? 0)));
  lines.push({ kind: "separator" });

  lines.push(columns("Bezahlt mit", PAYMENT_METHOD_LABELS[sale.paymentMethod]));
  if (sale.paymentMethod === "Cash") {
    lines.push(columns("Gegeben", formatChf(sale.cashGivenCents ?? 0)));
    lines.push(columns("Rückgeld", formatChf(sale.changeCents ?? 0)));
  }

  if (sale.pickupNumber) {
    lines.push({ kind: "feed" }, text("Abholnummer", { align: "center" }));
    lines.push(text(sale.pickupNumber, { align: "center", bold: true, large: true }));
  }

  // As on the receipt on screen: the checkout follows the settings, not the customer.
  const closing = company ? closingLines(company, company.checkoutAddressForm) : null;
  if (closing?.thanks || closing?.signature) {
    lines.push({ kind: "feed" });
    if (closing.thanks) lines.push(text(closing.thanks, { align: "center" }));
    if (closing.signature) lines.push(text(closing.signature, { align: "center", bold: true }));
  }

  return { lines };
}
