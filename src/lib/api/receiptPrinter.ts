import { invokeCommand } from "./client";
import type { PrinterPorts, ReceiptDocument, ReceiptPreview, ReceiptPrinterSettings } from "../../types/receiptPrinter";

export const receiptPrinterApi = {
  getSettings: () => invokeCommand<ReceiptPrinterSettings>("get_receipt_printer_settings"),
  saveSettings: (settings: ReceiptPrinterSettings) =>
    invokeCommand<ReceiptPrinterSettings>("save_receipt_printer_settings", { settings }),
  listPorts: () => invokeCommand<PrinterPorts>("list_receipt_printer_ports"),
  print: (document: ReceiptDocument, openDrawer: boolean) =>
    invokeCommand<void>("print_receipt", { document, openDrawer }),
  preview: (document: ReceiptDocument) => invokeCommand<ReceiptPreview>("preview_receipt", { document }),
  openCashDrawer: () => invokeCommand<void>("open_cash_drawer"),
  printTest: (settings: ReceiptPrinterSettings) => invokeCommand<void>("print_receipt_printer_test", { settings }),
  testCashDrawer: (settings: ReceiptPrinterSettings) => invokeCommand<void>("test_cash_drawer", { settings }),
};
