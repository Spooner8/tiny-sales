import { countryName, customerName } from "../../../types/customer";
import type { CompanyProfile } from "../../../types/companyProfile";
import type { Customer } from "../../../types/customer";

export interface DocumentLetterheadProps {
  company: CompanyProfile;
  /** None for the delivery note of a sale nobody was assigned to: no address. */
  customer: Customer | null;
}

/** Empty for a customer known by the company only. */
function recipientName(customer: Customer): string {
  const name = customerName(customer);
  if (!name) return "";
  const title = customer.gender === "male" ? "Herr " : customer.gender === "female" ? "Frau " : "";
  return `${title}${name}`;
}

/**
 * Top of invoices, reminders, order confirmations and delivery notes: on the
 * left the logo with the shop's details and VAT number below, on the right
 * the customer's address where the window of the envelope is.
 */
export function DocumentLetterhead({ company, customer }: DocumentLetterheadProps) {
  const senderLine = [company.name, company.street, company.postalCity].filter(Boolean).join(" · ");
  return (
    <header className="document-letterhead">
      <div className="document-sender">
        {company.logo && <img className="invoice-logo" src={company.logo} alt={company.name} />}
        <address className="invoice-company">
          <strong>{company.name}</strong>
          {company.street && <span>{company.street}</span>}
          {company.postalCity && <span>{company.postalCity}</span>}
          {company.phone && <span>{company.phone}</span>}
          {company.website && <span>{company.website}</span>}
          {company.vatNumber && <span>MWST-Nr. {company.vatNumber}</span>}
        </address>
      </div>

      {customer && (
        <address className="invoice-recipient">
          <span className="invoice-sender-line">{senderLine}</span>
          {customer.company && <span>{customer.company}</span>}
          {recipientName(customer) && <span>{recipientName(customer)}</span>}
          {customer.street && <span>{customer.street}</span>}
          {(customer.postalCode || customer.city) && (
            <span>{[customer.postalCode, customer.city].filter(Boolean).join(" ")}</span>
          )}
          {/* Abroad, the country goes on the last line in capitals, as the post wants it. */}
          {customer.country !== "CH" && <span>{countryName(customer.country).toUpperCase()}</span>}
        </address>
      )}
    </header>
  );
}
