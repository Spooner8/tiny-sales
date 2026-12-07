import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useCompanyProfileQuery } from "./useCompanyProfile";
import { receiptPrinterApi } from "../lib/api/receiptPrinter";
import { saleReceiptDocument } from "../lib/receiptPrinter/saleReceipt";
import type { ReceiptPrinterSettings } from "../types/receiptPrinter";
import type { PaymentMethod, SaleWithItems } from "../types/sale";

const SETTINGS_KEY = ["receiptPrinter", "settings"] as const;

export function useReceiptPrinterSettingsQuery() {
  return useQuery({ queryKey: SETTINGS_KEY, queryFn: receiptPrinterApi.getSettings });
}

export function useSaveReceiptPrinterSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (settings: ReceiptPrinterSettings) => receiptPrinterApi.saveSettings(settings),
    onSuccess: (settings) => queryClient.setQueryData(SETTINGS_KEY, settings),
  });
}

/** Printers and COM ports of this computer; read anew on every visit, a printer may just have been plugged in. */
export function useReceiptPrinterPortsQuery() {
  return useQuery({ queryKey: ["receiptPrinter", "ports"], queryFn: receiptPrinterApi.listPorts, staleTime: 0 });
}

export function useTestReceiptPrinter() {
  return useMutation({ mutationFn: (settings: ReceiptPrinterSettings) => receiptPrinterApi.printTest(settings) });
}

export function useTestCashDrawer() {
  return useMutation({ mutationFn: (settings: ReceiptPrinterSettings) => receiptPrinterApi.testCashDrawer(settings) });
}

/**
 * The receipt of `sale` as the receipt printer will print it, laid out by
 * the backend exactly as for printing. Only fetched while the receipt printer is on.
 */
export function useReceiptPreviewQuery(sale: SaleWithItems | null) {
  const { data: settings } = useReceiptPrinterSettingsQuery();
  const company = useCompanyProfileQuery();
  return useQuery({
    // The company's update time stands in for its logo, which is too big for a key.
    queryKey: ["receiptPrinter", "preview", sale?.sale.id, settings, company.dataUpdatedAt],
    queryFn: async () => {
      if (!sale || !settings) throw new Error("Die Quittung ist noch nicht geladen");
      return receiptPrinterApi.preview(await saleReceiptDocument(sale, company.data, settings, { copy: false }));
    },
    enabled: sale !== null && (settings?.enabled ?? false) && !company.isPending,
    staleTime: Infinity,
  });
}

/**
 * Receipts and the cash drawer at the checkout, as set up for this computer
 * (Einstellungen → Belege & Rechnungen). Receipts go either to the receipt
 * printer or through the Windows print dialog (see `Receipt`).
 */
export function useSaleReceiptPrinter() {
  const { data: settings } = useReceiptPrinterSettingsQuery();
  const { data: company } = useCompanyProfileQuery();
  // The sale whose receipt came out once: from then on only copies.
  const [printedSaleId, setPrintedSaleId] = useState<number | null>(null);

  const print = useMutation({
    mutationFn: async ({ sale, copy }: { sale: SaleWithItems; copy: boolean }) => {
      if (!settings) throw new Error("Die Einstellungen des Bondruckers sind noch nicht geladen");
      const document = await saleReceiptDocument(sale, company, settings, { copy });
      await receiptPrinterApi.print(document, false);
    },
    onSuccess: (_, { sale }) => setPrintedSaleId(sale.sale.id),
  });
  const drawer = useMutation({ mutationFn: () => receiptPrinterApi.openCashDrawer() });

  const enabled = settings?.enabled ?? false;
  const drawerEnabled = enabled && (settings?.cashDrawer ?? false);
  const opensDrawerFor = (method: PaymentMethod) =>
    drawerEnabled && (settings?.openDrawerOnCash ?? false) && method === "Cash";

  return {
    /** Receipts go to the receipt printer instead of the Windows print dialog. */
    enabled,
    /** Print the receipt as soon as a sale is booked (on either printer). */
    printAutomatically: settings?.printAutomatically ?? false,
    /** A cash drawer is connected to the receipt printer. */
    drawerEnabled,
    printing: print.isPending,
    printError: print.error?.message ?? null,
    drawerError: drawer.error?.message ?? null,

    /** Whether the receipt of this sale came out of the receipt printer already. */
    printed: (saleId: number) => printedSaleId === saleId,
    /** Prints the receipt of a sale; `copy` marks one printed again later. */
    print: (sale: SaleWithItems, copy: boolean) => print.mutate({ sale, copy }),
    openDrawer: () => drawer.mutate(),
    /** Clears the errors, e.g. when the next sale starts. */
    resetErrors() {
      print.reset();
      drawer.reset();
    },

    /** When a payment is to be confirmed: opens the drawer for cash, as set up. */
    onPaymentReview(method: PaymentMethod) {
      drawer.reset();
      if (opensDrawerFor(method)) drawer.mutate();
    },

    /** After a return was booked: opens the drawer for a cash refund, as set up. */
    afterRefund(method: PaymentMethod) {
      drawer.reset();
      if (opensDrawerFor(method)) drawer.mutate();
    },
  };
}
