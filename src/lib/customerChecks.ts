import { customerLabel, customerName, formatCustomerNumber } from "../types/customer";
import type { Customer } from "../types/customer";

// The checks of CustomerService, so the form shows problems right away.
// Keep both in sync; the backend stays authoritative.

/** Something like name@example.ch: one @, no spaces, a dot in the domain. */
export function isValidEmail(email: string): boolean {
  const at = email.indexOf("@");
  const domainParts = email.slice(at + 1).split(".");
  return (
    at > 0 &&
    !email.slice(at + 1).includes("@") &&
    !/\s/.test(email) &&
    domainParts.length >= 2 &&
    domainParts.every((part) => part !== "")
  );
}

/**
 * Swiss and international numbers as people write them, e.g.
 * "079 123 45 67", "+41 79 123 45 67", "044/123'45'67", "(044) 123-45-67":
 * digits with spaces, / ' - ( ), a leading + and 9 to 15 digits.
 */
export function isValidPhone(number: string): boolean {
  const rest = number.startsWith("+") ? number.slice(1) : number;
  const digits = rest.replace(/\D/g, "").length;
  return /^[\d /'()-]*$/.test(rest) && digits >= 9 && digits <= 15;
}

/**
 * Postal codes of the countries most customers come from; others are only
 * limited to what the QR payment part accepts.
 */
export function postalCodeError(country: string, code: string): string | null {
  const digits = (count: number) => new RegExp(`^\\d{${count}}$`).test(code);
  if (["CH", "LI", "AT"].includes(country)) return digits(4) ? null : `PLZ für ${country}: 4 Ziffern, z.B. 8000. Ist das Land richtig?`;
  if (["DE", "FR", "IT"].includes(country)) return digits(5) ? null : `PLZ für ${country}: 5 Ziffern, z.B. 10115. Ist das Land richtig?`;
  return code.length <= 16 ? null : "PLZ: höchstens 16 Zeichen";
}

/** Compared without case and extra spaces, so "anna  muster" is "Anna Muster". */
function normalize(value: string | null): string {
  return (value ?? "").trim().split(/\s+/).join(" ").toLowerCase();
}

type NameFields = Pick<Customer, "firstName" | "lastName" | "company" | "additionalInfo">;

/**
 * What two customers must not share: a person's first and last name (the
 * company aside), or the company of a customer without names, each with the
 * additional info. Same rule as `duplicate_key` in the backend.
 */
function duplicateKey(customer: NameFields): string {
  const named = normalize(customer.firstName) !== "" || normalize(customer.lastName) !== "";
  return [customer.firstName, customer.lastName, named ? "" : customer.company, customer.additionalInfo]
    .map(normalize)
    .join("\n");
}

/**
 * Another customer with the same name and additional info: the additional
 * info tells customers with the same name apart.
 */
export function findDuplicateCustomer(customers: Customer[], values: NameFields, selfId: number | null): Customer | null {
  const key = duplicateKey(values);
  return customers.find((c) => c.id !== selfId && duplicateKey(c) === key) ?? null;
}

export function duplicateCustomerMessage(duplicate: Customer): string {
  const info = duplicate.additionalInfo ? `mit der Zusatzinfo «${duplicate.additionalInfo}»` : "ohne Zusatzinfo";
  const inactive = duplicate.active ? "" : ", deaktiviert";
  return (
    `Den Kunden «${customerLabel(customerName(duplicate), duplicate.company)}» ${info} gibt es bereits (Kunden-Nr. ${formatCustomerNumber(duplicate.id)}${inactive}). ` +
    "Für einen weiteren Kunden mit diesem Namen bitte eine abweichende Zusatzinfo erfassen."
  );
}
