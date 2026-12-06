import type { Customer } from "../types/customer";

/** Postal code -> places, the likeliest first. */
export type PostalCodePlaces = Record<string, string[]>;

// GeoNames data (CC BY 4.0), written by scripts/update-postal-codes.mjs.
// Each country is its own chunk, loaded only once a customer is from there.
const loaders = import.meta.glob<PostalCodePlaces>("../data/postalCodes/*.json", { import: "default" });

function loaderFor(country: string) {
  return loaders[`../data/postalCodes/${country}.json`];
}

export function hasPostalCodeData(country: string): boolean {
  return loaderFor(country) !== undefined;
}

export function loadPostalCodePlaces(country: string): Promise<PostalCodePlaces> {
  const load = loaderFor(country);
  return load ? load() : Promise.resolve({});
}

/**
 * Places for a postal code: from the data first, then those of existing
 * customers, which also covers countries without data.
 */
export function placesForPostalCode(
  data: PostalCodePlaces | undefined,
  customers: Customer[],
  country: string,
  postalCode: string,
): string[] {
  const code = postalCode.trim();
  if (!code) return [];
  const places = [...(data?.[code] ?? [])];
  for (const customer of customers) {
    const city = customer.city?.trim();
    if (city && customer.country === country && customer.postalCode?.trim() === code && !places.includes(city)) {
      places.push(city);
    }
  }
  return places;
}
