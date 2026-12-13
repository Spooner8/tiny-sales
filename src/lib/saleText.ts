import { formatChf } from "./money/change";
import { formatPercent } from "./money/discount";
import type { CompanyProfile } from "../types/companyProfile";
import { customerName } from "../types/customer";
import type { AddressForm, Customer } from "../types/customer";
import type { Sale, SaleDiscount, SaleItemDetail } from "../types/sale";

// Wording shared by receipts and invoices.

/** A sale's UTC timestamp from the database in local time, e.g. "07.12.2026, 14:30". */
export function formatSaleTimestamp(timestamp: string): string {
  const date = new Date(timestamp.replace(" ", "T") + "Z");
  if (Number.isNaN(date.getTime())) return timestamp;
  return date.toLocaleString("de-CH", { dateStyle: "medium", timeStyle: "short" });
}

/**
 * The opening of a letter. Du takes the first name; without one it falls back
 * to the formal opening. A customer known by the company only is greeted as a team.
 */
export function customerSalutation(customer: Customer): string {
  const firstName = customer.firstName.trim();
  const lastName = customer.lastName.trim();
  if (customer.addressForm === "informal") {
    if (firstName) {
      if (customer.gender === "male") return `Lieber ${firstName}`;
      if (customer.gender === "female") return `Liebe ${firstName}`;
      return `Guten Tag ${firstName}`;
    }
    if (!lastName) return "Hallo zusammen";
  }
  if (lastName && customer.gender === "male") return `Sehr geehrter Herr ${lastName}`;
  if (lastName && customer.gender === "female") return `Sehr geehrte Frau ${lastName}`;
  const name = customerName(customer);
  return name ? `Guten Tag ${name}` : "Sehr geehrte Damen und Herren";
}

/** The wording for how the reader is addressed, Sie or Du. */
export function byAddressForm(form: AddressForm, formal: string, informal: string): string {
  return form === "informal" ? informal : formal;
}

/**
 * Thank-you and signature line at the foot of receipts and invoices. The Du
 * lines are optional: left empty, the Sie lines stand in for them.
 */
export function closingLines(company: CompanyProfile, form: AddressForm): { thanks: string; signature: string } {
  if (form === "informal") {
    return {
      thanks: company.receiptThanksInformal || company.receiptThanks,
      signature: company.receiptSignatureInformal || company.receiptSignature,
    };
  }
  return { thanks: company.receiptThanks, signature: company.receiptSignature };
}

/** Explains why a line costs less than its regular price, e.g. "Aktion −20 %". */
export function lineDiscountNote(
  item: Pick<
    SaleItemDetail,
    "unitPriceCents" | "listPriceCents" | "lineDiscountKind" | "lineDiscountValue" | "articleDiscountPercent"
  >,
): string | null {
  if (item.unitPriceCents >= item.listPriceCents) return null;
  let reason = "Rabatt";
  if (item.lineDiscountKind === "percent" && item.lineDiscountValue !== null) {
    reason = `Rabatt −${formatPercent(item.lineDiscountValue)}`;
  } else if (item.lineDiscountKind === "amount" && item.lineDiscountValue !== null) {
    reason = `Nachlass −${formatChf(item.lineDiscountValue)}`;
  } else if (item.lineDiscountKind === "price") {
    reason = "Preis angepasst";
  } else if (item.articleDiscountPercent > 0) {
    reason = `Aktion −${formatPercent(item.articleDiscountPercent)}`;
  }
  return `${reason} · statt ${formatChf(item.listPriceCents)}`;
}

/** e.g. "inkl. 8.1 % MWST"; null if the sale shows no VAT. */
export function vatLabel(sale: Sale): string | null {
  if (!sale.vatRatePercent || sale.vatCents === null) return null;
  return `inkl. ${formatPercent(sale.vatRatePercent)} MWST`;
}

/** e.g. "inkl. 8.1 % MWST" for a rate; null for none. */
export function vatRateLabel(ratePercent: number | null): string | null {
  return ratePercent ? `inkl. ${formatPercent(ratePercent)} MWST` : null;
}

/** As `saleDiscountLabel`, for the discount of an order not billed yet. */
export function orderDiscountLabel(discount: SaleDiscount | null): string {
  if (discount?.kind === "percent") {
    const scope = discount.cumulative ? "" : " (ohne rabattierte Artikel)";
    return `Gesamtrabatt ${formatPercent(discount.value)}${scope}`;
  }
  return "Gesamtrabatt";
}

export function saleDiscountLabel(sale: Sale): string {
  if (sale.discountKind === "percent" && sale.discountPercent !== null) {
    const scope = sale.discountCumulative === false ? " (ohne rabattierte Artikel)" : "";
    return `Gesamtrabatt ${formatPercent(sale.discountPercent)}${scope}`;
  }
  return "Gesamtrabatt";
}
