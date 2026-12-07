use serde::{Deserialize, Serialize};

/// How the receipt printer is reached.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum PrinterConnection {
    /// A printer installed in Windows (USB with the manufacturer's driver or
    /// "Generic / Text Only"); the data is passed through the spooler unchanged.
    #[default]
    WindowsPrinter,
    /// A (virtual) COM port, as some USB printers offer one.
    SerialPort,
}

/// The command set the printer understands.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum PrinterProtocol {
    /// Epson's ESC/POS, understood by most receipt printers.
    #[default]
    EscPos,
    /// Star Micronics' own command set (Star Line Mode).
    StarLine,
}

/// Connector pin of the drawer kick-out port the drawer is wired to.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum DrawerPin {
    #[default]
    Pin2,
    Pin5,
}

/// How this computer prints receipts, and its cash drawer. Kept in the config
/// file, not the database: computers sharing a database each have their own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ReceiptPrinterSettings {
    /// Receipts go to the receipt printer; otherwise through the Windows
    /// print dialog on A4 or A5 (one printer for receipts at a time).
    pub enabled: bool,
    pub connection: PrinterConnection,
    /// Name of the Windows printer (for `WindowsPrinter`).
    pub printer_name: String,
    /// e.g. "COM3" (for `SerialPort`).
    pub serial_port: String,
    pub protocol: PrinterProtocol,
    /// Characters of the normal font per line: 48 or 42 on 80 mm paper, 32 on 58 mm.
    pub characters_per_line: u8,
    pub print_logo: bool,
    pub cut_paper: bool,
    /// Print the receipt as soon as a sale is booked instead of on request,
    /// on either printer (a receipt is only required when asked for).
    pub print_automatically: bool,
    /// A cash drawer is connected to the printer.
    pub cash_drawer: bool,
    pub drawer_pin: DrawerPin,
    /// Open the drawer when a sale is paid or a return refunded in cash.
    pub open_drawer_on_cash: bool,
}

impl Default for ReceiptPrinterSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            connection: PrinterConnection::WindowsPrinter,
            printer_name: String::new(),
            serial_port: String::new(),
            protocol: PrinterProtocol::EscPos,
            characters_per_line: 48,
            print_logo: true,
            cut_paper: true,
            print_automatically: true,
            cash_drawer: false,
            drawer_pin: DrawerPin::Pin2,
            open_drawer_on_cash: true,
        }
    }
}

/// What can be chosen as the printer's connection on this computer.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterPorts {
    pub printers: Vec<String>,
    pub serial_ports: Vec<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Align {
    #[default]
    Left,
    Center,
    Right,
}

/// A receipt independent of the printer: the frontend describes what to
/// print, the layout to the paper width and the printer commands happen here.
#[derive(Debug, Clone, Deserialize)]
pub struct ReceiptDocument {
    pub lines: Vec<ReceiptLine>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ReceiptLine {
    /// Wrapped at word boundaries; leading spaces indent every line of it.
    Text {
        text: String,
        #[serde(default)]
        align: Align,
        #[serde(default)]
        bold: bool,
        /// Double width and height.
        #[serde(default)]
        large: bool,
    },
    /// `left` and `right` on one line, e.g. a label and an amount.
    Columns {
        left: String,
        right: String,
        #[serde(default)]
        bold: bool,
        #[serde(default)]
        large: bool,
    },
    /// A dashed line over the full width.
    Separator,
    /// An empty line.
    Feed,
    /// A black-and-white picture, centred: rows of `width` dots, packed
    /// eight dots per byte with the leftmost dot in the highest bit.
    Image { width: u16, height: u16, data: Vec<u8> },
}

/// One line as it comes out of the printer: laid out on the paper width,
/// so the preview on screen matches the paper character by character.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum PrintedLine {
    /// Fits the line; `large` lines hold half as many characters.
    Text { text: String, align: Align, bold: bool, large: bool },
    /// Centred; packed as in `ReceiptLine::Image`.
    Image { width: u16, height: u16, data: Vec<u8> },
}

/// A receipt as the receipt printer will print it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptPreview {
    pub characters_per_line: u8,
    pub lines: Vec<PrintedLine>,
}
