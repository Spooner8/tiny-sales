import { useQuery } from "@tanstack/react-query";

import { loadPage, loadPageList } from "../lib/help/wiki";

const FIVE_MINUTES = 5 * 60 * 1000;

/** A page of the help; the browser's own cache adds a few minutes on top. */
export function useHelpPageQuery(page: string | null) {
  return useQuery({
    queryKey: ["help", "page", page],
    queryFn: () => loadPage(page ?? ""),
    enabled: page !== null,
    staleTime: FIVE_MINUTES,
    retry: false,
  });
}

export function useHelpPageListQuery(enabled: boolean) {
  return useQuery({
    queryKey: ["help", "pages"],
    queryFn: loadPageList,
    enabled,
    staleTime: FIVE_MINUTES,
    retry: false,
  });
}
