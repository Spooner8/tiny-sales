use crate::error::AppError;

use super::model::{
    Align, DrawerPin, PrinterConnection, PrinterPorts, ReceiptDocument, ReceiptLine, ReceiptPreview,
    ReceiptPrinterSettings,
};
use super::{layout, protocol, transport};

pub const MIN_CHARACTERS_PER_LINE: u8 = 24;
pub const MAX_CHARACTERS_PER_LINE: u8 = 64;

pub struct ReceiptPrinterService;

impl ReceiptPrinterService {
    /// Settings are only checked once the printer is switched on, so they
    /// can be saved half-done while setting it up.
    pub fn validate(settings: &ReceiptPrinterSettings) -> Result<(), AppError> {
        if settings.enabled {
            Self::validate_connection(settings)?;
        }
        Ok(())
    }

    fn validate_connection(settings: &ReceiptPrinterSettings) -> Result<(), AppError> {
        match settings.connection {
            PrinterConnection::WindowsPrinter if settings.printer_name.trim().is_empty() => {
                return Err(AppError::Validation("Bitte einen Drucker wählen".into()));
            }
            PrinterConnection::SerialPort if !is_com_port(&settings.serial_port) => {
                return Err(AppError::Validation("Bitte einen COM-Anschluss wie COM3 wählen".into()));
            }
            _ => {}
        }
        if !(MIN_CHARACTERS_PER_LINE..=MAX_CHARACTERS_PER_LINE).contains(&settings.characters_per_line) {
            return Err(AppError::Validation(format!(
                "Zeichen pro Zeile: bitte einen Wert von {MIN_CHARACTERS_PER_LINE} bis {MAX_CHARACTERS_PER_LINE}"
            )));
        }
        Ok(())
    }

    /// The configured printer, or an error if none is switched on.
    pub fn require_enabled(settings: &ReceiptPrinterSettings) -> Result<(), AppError> {
        if !settings.enabled {
            return Err(AppError::Validation(
                "Es ist kein Bondrucker eingerichtet (Einstellungen → Belege & Rechnungen)".into(),
            ));
        }
        Ok(())
    }

    /// Prints `document`; with `open_drawer` the drawer opens as well, if one is connected.
    pub fn print(
        settings: &ReceiptPrinterSettings,
        document: &ReceiptDocument,
        open_drawer: bool,
    ) -> Result<(), AppError> {
        Self::validate_connection(settings)?;
        let data = layout::render(document, settings, open_drawer && settings.cash_drawer)?;
        transport::send(settings, &data)
    }

    /// `document` as the configured printer would print it, for the screen.
    pub fn preview(settings: &ReceiptPrinterSettings, document: &ReceiptDocument) -> Result<ReceiptPreview, AppError> {
        Ok(ReceiptPreview {
            characters_per_line: settings.characters_per_line,
            lines: layout::lay_out(document, settings)?,
        })
    }

    pub fn open_drawer(settings: &ReceiptPrinterSettings) -> Result<(), AppError> {
        Self::validate_connection(settings)?;
        if !settings.cash_drawer {
            return Err(AppError::Validation("Es ist keine Kassenschublade eingerichtet".into()));
        }
        let mut data = protocol::init(settings.protocol);
        data.extend(protocol::open_drawer(settings.protocol, settings.drawer_pin));
        transport::send(settings, &data)
    }

    pub fn print_test_page(settings: &ReceiptPrinterSettings) -> Result<(), AppError> {
        Self::print(settings, &test_page(settings), false)
    }

    pub fn ports() -> PrinterPorts {
        PrinterPorts {
            printers: transport::installed_printers(),
            serial_ports: transport::serial_ports(),
        }
    }
}

fn is_com_port(port: &str) -> bool {
    port.strip_prefix("COM")
        .is_some_and(|number| !number.is_empty() && number.chars().all(|c| c.is_ascii_digit()))
}

/// Shows whether the width, the umlauts and the text styles come out right.
fn test_page(settings: &ReceiptPrinterSettings) -> ReceiptDocument {
    let text = |text: &str| ReceiptLine::Text { text: text.into(), align: Align::Left, bold: false, large: false };
    let width = usize::from(settings.characters_per_line);
    let ruler: String = (1..=width).map(|i| char::from(b'0' + (i % 10) as u8)).collect();

    let mut lines = vec![
        ReceiptLine::Text { text: "Testdruck".into(), align: Align::Center, bold: true, large: true },
        ReceiptLine::Text { text: "Tiny Sales".into(), align: Align::Center, bold: false, large: false },
        ReceiptLine::Separator,
        text(&format!("Die Ziffern füllen genau eine Zeile ({width} Zeichen):")),
        text(&ruler),
        ReceiptLine::Feed,
        text("Umlaute: ä ö ü Ä Ö Ü é è à ç"),
        ReceiptLine::Text { text: "Fett gedruckt".into(), align: Align::Left, bold: true, large: false },
        ReceiptLine::Text { text: "Gross".into(), align: Align::Left, bold: false, large: true },
        ReceiptLine::Text { text: "Zentriert".into(), align: Align::Center, bold: false, large: false },
        ReceiptLine::Columns { left: "Links".into(), right: "Rechts".into(), bold: false, large: false },
    ];
    if settings.cash_drawer {
        let pin = match settings.drawer_pin {
            DrawerPin::Pin2 => 2,
            DrawerPin::Pin5 => 5,
        };
        lines.push(text(&format!("Kassenschublade an Pin {pin}")));
    }
    lines.push(ReceiptLine::Separator);
    ReceiptDocument { lines }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn incomplete_settings_can_be_saved_while_switched_off() {
        let settings = ReceiptPrinterSettings::default();
        assert!(ReceiptPrinterService::validate(&settings).is_ok());
        assert!(ReceiptPrinterService::validate(&ReceiptPrinterSettings { enabled: true, ..settings }).is_err());
    }

    #[test]
    fn checks_the_connection_and_the_width() {
        let windows = ReceiptPrinterSettings {
            enabled: true,
            printer_name: "EPSON TM-T20III".into(),
            ..Default::default()
        };
        assert!(ReceiptPrinterService::validate(&windows).is_ok());
        assert!(ReceiptPrinterService::validate(&ReceiptPrinterSettings { characters_per_line: 80, ..windows.clone() }).is_err());

        let serial = |port: &str| ReceiptPrinterSettings {
            enabled: true,
            connection: PrinterConnection::SerialPort,
            serial_port: port.into(),
            ..Default::default()
        };
        assert!(ReceiptPrinterService::validate(&serial("COM12")).is_ok());
        assert!(ReceiptPrinterService::validate(&serial("COM")).is_err());
        assert!(ReceiptPrinterService::validate(&serial(r"C:\Windows")).is_err());
    }

    #[test]
    fn test_page_fits_the_width() {
        let settings = ReceiptPrinterSettings { characters_per_line: 42, ..Default::default() };
        let page = layout::render(&test_page(&settings), &settings, false).unwrap();
        assert!(page.windows(43).any(|w| w == b"123456789012345678901234567890123456789012\n"));
    }
}
