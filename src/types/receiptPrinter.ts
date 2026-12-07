export const PRINTER_CONNECTIONS = ["WindowsPrinter", "SerialPort"] as const;
export type PrinterConnection = (typeof PRINTER_CONNECTIONS)[number];

export const PRINTER_CONNECTION_LABELS: Record<PrinterConnection, string> = {
  WindowsPrinter: "Windows-Drucker (USB)",
  SerialPort: "COM-Anschluss (USB-Seriell)",
};

export const PRINTER_PROTOCOLS = ["EscPos", "StarLine"] as const;
export type PrinterProtocol = (typeof PRINTER_PROTOCOLS)[number];

export const PRINTER_PROTOCOL_LABELS: Record<PrinterProtocol, string> = {
  EscPos: "ESC/POS (Epson, Bixolon, Citizen und die meisten Bondrucker)",
  StarLine: "Star Line Mode (Star Micronics)",
};

export const DRAWER_PINS = ["Pin2", "Pin5"] as const;
export type DrawerPin = (typeof DRAWER_PINS)[number];

export const DRAWER_PIN_LABELS: Record<DrawerPin, string> = {
  Pin2: "Pin 2 (üblich)",
  Pin5: "Pin 5",
};

/** Common paper widths; 24 to 64 characters are accepted. */
export const CHARACTERS_PER_LINE_PRESETS = [
  { value: 48, label: "80 mm – 48 Zeichen pro Zeile" },
  { value: 42, label: "80 mm – 42 Zeichen pro Zeile" },
  { value: 32, label: "58 mm – 32 Zeichen pro Zeile" },
] as const;

/** Dots per character of the printer's normal font, to size the logo. */
export const DOTS_PER_CHARACTER = 12;

/** Receipt printer and cash drawer of this computer (mirrors `ReceiptPrinterSettings`). */
export interface ReceiptPrinterSettings {
  enabled: boolean;
  connection: PrinterConnection;
  printerName: string;
  serialPort: string;
  protocol: PrinterProtocol;
  charactersPerLine: number;
  printLogo: boolean;
  cutPaper: boolean;
  printAutomatically: boolean;
  cashDrawer: boolean;
  drawerPin: DrawerPin;
  openDrawerOnCash: boolean;
}

export interface PrinterPorts {
  printers: string[];
  serialPorts: string[];
}

/** Logos are printed with ESC/POS only. */
export function printsImages(protocol: PrinterProtocol): boolean {
  return protocol === "EscPos";
}

export type Align = "left" | "center" | "right";

/** One line of a receipt, laid out on the paper width by the backend (mirrors `ReceiptLine`). */
export type ReceiptLine =
  | { kind: "text"; text: string; align?: Align; bold?: boolean; large?: boolean }
  | { kind: "columns"; left: string; right: string; bold?: boolean; large?: boolean }
  | { kind: "separator" }
  | { kind: "feed" }
  /** Rows of `width` dots, eight per byte, leftmost dot in the highest bit. */
  | { kind: "image"; width: number; height: number; data: number[] };

export interface ReceiptDocument {
  lines: ReceiptLine[];
}

/** One line as the printer prints it, already fitted to the paper width (mirrors `PrintedLine`). */
export type PrintedLine =
  | { kind: "text"; text: string; align: Align; bold: boolean; large: boolean }
  | { kind: "image"; width: number; height: number; data: number[] };

/** A receipt as the receipt printer will print it (mirrors `ReceiptPreview`). */
export interface ReceiptPreview {
  charactersPerLine: number;
  lines: PrintedLine[];
}
