import { useQuery } from "@tanstack/react-query";

import { hasPostalCodeData, loadPostalCodePlaces } from "../lib/postalCodes";

/** The postal codes of a country; they ship with the app and never change while it runs. */
export function usePostalCodePlacesQuery(country: string) {
  return useQuery({
    queryKey: ["postalCodes", country],
    queryFn: () => loadPostalCodePlaces(country),
    enabled: hasPostalCodeData(country),
    staleTime: Infinity,
    gcTime: Infinity,
  });
}
