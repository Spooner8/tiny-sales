import { listen } from "@tauri-apps/api/event";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";

import { OPEN_SALES_KEY } from "./useOpenSales";
import { devicesApi } from "../lib/api/devices";
import { getRemoteStatus, subscribeRemoteStatus } from "../lib/connection";
import {
  forgetOpenSale,
  hasPendingSave,
  isUnsavedOpenSale,
  nextOpenSaleNumber,
  openSaleTitle,
  persistOpenSale,
  wasClosedHere,
} from "../lib/openSales";
import {
  addInfoNotice,
  addReceivedSaleNotice,
  dismissReceivedSaleNotice,
  getInfoNotices,
  getReceivedSaleNotices,
  getRequestedOpenSaleId,
  subscribeReceivedSales,
} from "../lib/receivedSales";
import { IDLE_DISPLAY } from "../types/customerDisplay";
import type { CustomerDisplayState } from "../types/customerDisplay";
import type { ReceivedOpenSale, RemoteStatus, SharingStatus } from "../types/devices";
import type { OpenSale } from "../types/openSale";

const SHARING_KEY = ["devices", "sharing"] as const;

/** This computer as the main till; refreshed now and then while shown, as devices come and go. */
export function useSharingStatusQuery(enabled = true) {
  return useQuery({ queryKey: SHARING_KEY, queryFn: devicesApi.getSharingStatus, refetchInterval: 30_000, enabled });
}

function useSharingMutation<T>(mutationFn: (value: T) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (result) => {
      if (result && typeof result === "object" && "enabled" in result) {
        queryClient.setQueryData(SHARING_KEY, result as SharingStatus);
      } else {
        queryClient.invalidateQueries({ queryKey: SHARING_KEY });
      }
    },
  });
}

export function useStartSharing() {
  return useSharingMutation<void>(() => devicesApi.startSharing());
}

export function useStopSharing() {
  return useSharingMutation<void>(() => devicesApi.stopSharing());
}

export function useDisconnectDevice() {
  return useSharingMutation<string>((id) => devicesApi.disconnectDevice(id));
}

export function useNewComputerCode() {
  return useSharingMutation<void>(() => devicesApi.newComputerCode());
}

export function useRenewPhoneCode() {
  return useSharingMutation<void>(() => devicesApi.renewPhoneCode());
}

/** Where this computer's data comes from; follows the connection's state. */
export function useRemoteStatus(): RemoteStatus {
  return useSyncExternalStore(subscribeRemoteStatus, getRemoteStatus);
}

// Connecting or disconnecting switches all data: the window starts afresh.
export function useConnectToMain() {
  return useMutation({
    mutationFn: ({ address, code, name }: { address: string; code: string; name: string }) =>
      devicesApi.connectToMain(address, code, name),
    onSuccess: () => window.location.reload(),
  });
}

export function useDisconnectFromMain() {
  return useMutation({
    mutationFn: () => devicesApi.disconnectFromMain(),
    onSuccess: () => window.location.reload(),
  });
}

export function useReceivedSaleNotices() {
  return useSyncExternalStore(subscribeReceivedSales, getReceivedSaleNotices);
}

export function useInfoNotices() {
  return useSyncExternalStore(subscribeReceivedSales, getInfoNotices);
}

export function useRequestedOpenSaleId() {
  return useSyncExternalStore(subscribeReceivedSales, getRequestedOpenSaleId);
}

/** Queries of things the other computers don't change, or that would be costly to repeat. */
const KEPT_ON_DATA_CHANGE = new Set(["openSales", "app", "devices", "receiptPrinter"]);

/**
 * Shows an open sale as another till (or a phone) stored it: a new tab, or
 * the changed one. Every till keeps the same tabs; for the same tab changed
 * at two tills at once, the last change counts.
 */
function applyRemoteOpenSale(queryClient: QueryClient, remote: OpenSale) {
  // A change made here is still to be saved and newer; and one closed here stays closed.
  if (hasPendingSave(remote.id) || wasClosedHere(remote.id)) return;
  const sales = queryClient.getQueryData<OpenSale[]>(OPEN_SALES_KEY);
  // Not loaded yet: it comes with the first load from the database.
  if (!sales) return;
  let next = sales.filter((sale) => sale.id !== remote.id);
  // Two tills opened a tab with the same number at once: the one with the
  // larger id moves, at every till the same, so they agree. An empty tab of
  // this till, which the others don't know, always moves.
  const clash = next.find((sale) => sale.number === remote.number);
  if (clash && (clash.id > remote.id || isUnsavedOpenSale(clash.id))) {
    const moved = { ...clash, number: nextOpenSaleNumber([...next, remote]) };
    next = next.map((sale) => (sale.id === clash.id ? moved : sale));
    persistOpenSale(moved);
  }
  queryClient.setQueryData<OpenSale[]>(OPEN_SALES_KEY, [...next, remote].sort((a, b) => a.number - b.number));
}

/** A sale a phone sent to this till: its tab, and a notice to open it. */
function receiveOpenSale(queryClient: QueryClient, { from, sale }: ReceivedOpenSale) {
  applyRemoteOpenSale(queryClient, sale);
  addReceivedSaleNotice({
    saleId: sale.id,
    from,
    title: openSaleTitle(sale),
    itemCount: sale.items.reduce((sum, item) => sum + item.quantity, 0),
  });
}

/** Another till completed or cancelled the sale: its tab goes here too, at once. */
function dropClosedOpenSale(queryClient: QueryClient, { id, by }: { id: string; by: string }) {
  forgetOpenSale(id);
  dismissReceivedSaleNotice(id);
  const sales = queryClient.getQueryData<OpenSale[]>(OPEN_SALES_KEY);
  const closed = sales?.find((sale) => sale.id === id);
  if (!closed) return;
  queryClient.setQueryData<OpenSale[]>(OPEN_SALES_KEY, sales?.filter((sale) => sale.id !== id));
  addInfoNotice(`«${openSaleTitle(closed)}» wurde an der Kasse «${by}» abgeschlossen oder abgebrochen.`);
}

/**
 * Follows what other devices do: data changed by a connected computer (or,
 * on a connected computer, at the main till), sales sent by phones, and
 * devices connecting or leaving. Mounted once, in the root layout.
 */
export function useDeviceEvents() {
  const queryClient = useQueryClient();
  useEffect(() => {
    const unlisteners = [
      listen("devices:data-changed", () =>
        queryClient.invalidateQueries({
          predicate: (query) => !KEPT_ON_DATA_CHANGE.has(String(query.queryKey[0])),
        }),
      ),
      listen("devices:changed", () => queryClient.invalidateQueries({ queryKey: ["devices"] })),
      listen<ReceivedOpenSale>("devices:open-sale", (event) => receiveOpenSale(queryClient, event.payload)),
      listen<{ id: string; by: string }>("devices:open-sale-closed", (event) =>
        dropClosedOpenSale(queryClient, event.payload),
      ),
      listen<OpenSale>("devices:open-sale-changed", (event) => applyRemoteOpenSale(queryClient, event.payload)),
    ];
    return () => {
      for (const unlisten of unlisteners) void unlisten.then((stop) => stop());
    };
  }, [queryClient]);
}

/** A new one-time link for a customer display of this till. */
export function useCustomerDisplayPairing() {
  return useMutation({ mutationFn: () => devicesApi.customerDisplayPairing() });
}

/** Changes in quick succession (typing, scanning) are sent as one. */
const DISPLAY_DELAY_MS = 150;

/**
 * Shows `state` on the customer displays of this till, whenever it changes,
 * and the welcome again when the page using it is left.
 */
export function useCustomerDisplay(state: CustomerDisplayState) {
  const key = JSON.stringify(state);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      devicesApi.publishCustomerDisplay(JSON.parse(key) as CustomerDisplayState).catch(() => undefined);
    }, DISPLAY_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [key]);
  useEffect(
    () => () => {
      devicesApi.publishCustomerDisplay(IDLE_DISPLAY).catch(() => undefined);
    },
    [],
  );
}
