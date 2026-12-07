//! Lays a receipt out on the paper width and turns it into printer commands.

use crate::error::AppError;

use super::codepage::{encode, printable};
use super::model::{Align, PrintedLine, ReceiptDocument, ReceiptLine, ReceiptPrinterSettings};
use super::protocol::{self, LF};

/// Dots per character of the normal font (Font A, 12 x 24) on both command sets.
const DOTS_PER_CHARACTER: u16 = 12;
const MAX_IMAGE_HEIGHT: u16 = 1200;

/// `document` broken into the lines the printer prints, in the characters
/// it can print. Both the printout and the preview on screen come from this.
pub fn lay_out(document: &ReceiptDocument, settings: &ReceiptPrinterSettings) -> Result<Vec<PrintedLine>, AppError> {
    let width = usize::from(settings.characters_per_line);
    let text_lines = |lines: Vec<String>, align: Align, bold: bool, large: bool| {
        lines.into_iter().map(move |text| PrintedLine::Text { text, align, bold, large })
    };

    let mut out = Vec::new();
    for line in &document.lines {
        match line {
            ReceiptLine::Text { text, align, bold, large } => {
                let lines = wrap(&printable(text), line_width(width, *large));
                out.extend(text_lines(lines, *align, *bold, *large));
            }
            ReceiptLine::Columns { left, right, bold, large } => {
                let lines = columns(&printable(left), &printable(right), line_width(width, *large));
                out.extend(text_lines(lines, Align::Left, *bold, *large));
            }
            ReceiptLine::Separator => out.extend(text_lines(vec!["-".repeat(width)], Align::Left, false, false)),
            ReceiptLine::Feed => out.extend(text_lines(vec![String::new()], Align::Left, false, false)),
            ReceiptLine::Image { width: dots, height, data } => {
                check_image(*dots, *height, data, settings)?;
                if protocol::prints_images(settings.protocol) {
                    out.push(PrintedLine::Image { width: *dots, height: *height, data: data.clone() });
                }
            }
        }
    }
    Ok(out)
}

/// The commands that print `document`; with `open_drawer` the drawer opens
/// first, so it does not wait for the paper.
pub fn render(
    document: &ReceiptDocument,
    settings: &ReceiptPrinterSettings,
    open_drawer: bool,
) -> Result<Vec<u8>, AppError> {
    let protocol = settings.protocol;
    let lines = lay_out(document, settings)?;
    let mut out = protocol::init(protocol);
    if open_drawer {
        out.extend(protocol::open_drawer(protocol, settings.drawer_pin));
    }

    for line in &lines {
        match line {
            PrintedLine::Text { text, align, bold, large } => {
                push_styled(&mut out, settings, *align, *bold, *large, text);
            }
            PrintedLine::Image { width, height, data } => {
                out.extend(protocol::align(protocol, Align::Center));
                out.extend(protocol::raster_image(*width, *height, data));
                out.extend(protocol::align(protocol, Align::Left));
            }
        }
    }

    if settings.cut_paper {
        out.extend(protocol::cut(protocol));
    } else {
        out.extend(protocol::tear_off_feed());
    }
    Ok(out)
}

/// Large text is twice as wide, so half as many characters fit.
fn line_width(width: usize, large: bool) -> usize {
    if large { width / 2 } else { width }.max(1)
}

fn push_styled(
    out: &mut Vec<u8>,
    settings: &ReceiptPrinterSettings,
    align: Align,
    bold: bool,
    large: bool,
    line: &str,
) {
    let protocol = settings.protocol;
    if align != Align::Left {
        out.extend(protocol::align(protocol, align));
    }
    if bold {
        out.extend(protocol::bold(protocol, true));
    }
    if large {
        out.extend(protocol::large(protocol, true));
    }
    out.extend(encode(line));
    out.push(LF);
    if large {
        out.extend(protocol::large(protocol, false));
    }
    if bold {
        out.extend(protocol::bold(protocol, false));
    }
    if align != Align::Left {
        out.extend(protocol::align(protocol, Align::Left));
    }
}

fn check_image(width: u16, height: u16, data: &[u8], settings: &ReceiptPrinterSettings) -> Result<(), AppError> {
    let max_width = u16::from(settings.characters_per_line) * DOTS_PER_CHARACTER;
    let expected_len = usize::from(width.div_ceil(8)) * usize::from(height);
    if width == 0 || height == 0 || width > max_width || height > MAX_IMAGE_HEIGHT || data.len() != expected_len {
        return Err(AppError::Validation("Das Logo kann so nicht gedruckt werden".into()));
    }
    Ok(())
}

/// Breaks `text` into lines of at most `width` characters at spaces; a word
/// longer than a line is split. Leading spaces indent every line.
pub fn wrap(text: &str, width: usize) -> Vec<String> {
    let width = width.max(1);
    let indent_len = text.chars().take_while(|&c| c == ' ').count().min(width / 2);
    let indent = " ".repeat(indent_len);

    let mut lines = Vec::new();
    let mut current = indent.clone();
    let mut current_len = indent_len;
    for word in text.split_whitespace() {
        let mut word: Vec<char> = word.chars().collect();
        loop {
            let separator = usize::from(current_len > indent_len);
            if current_len + separator + word.len() <= width {
                if separator == 1 {
                    current.push(' ');
                }
                current.extend(word.iter());
                current_len += separator + word.len();
                break;
            }
            if current_len > indent_len {
                lines.push(std::mem::replace(&mut current, indent.clone()));
                current_len = indent_len;
                continue;
            }
            // Too long even for an empty line.
            let room = width - indent_len;
            current.extend(word[..room].iter());
            lines.push(std::mem::replace(&mut current, indent.clone()));
            word.drain(..room);
        }
    }
    if current_len > indent_len || lines.is_empty() {
        lines.push(current);
    }
    lines
}

/// `left` and `right` on one line with `right` flush right, e.g. a label
/// and an amount. If they don't fit, `right` goes on lines of its own.
pub fn columns(left: &str, right: &str, width: usize) -> Vec<String> {
    let width = width.max(1);
    let right = right.trim();
    let right_len = right.chars().count();
    let mut lines = wrap(left, width);
    if right_len == 0 {
        return lines;
    }

    let last = lines.last_mut().expect("wrap returns at least one line");
    let last_len = last.chars().count();
    let gap = usize::from(last_len > 0);
    if last_len + gap + right_len <= width {
        last.push_str(&" ".repeat(width - last_len - right_len));
        last.push_str(right);
    } else {
        lines.extend(wrap(right, width).into_iter().map(|part| format!("{part:>width$}")));
    }
    lines
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::receipt_printer::model::{DrawerPin, PrinterProtocol};

    fn settings(protocol: PrinterProtocol) -> ReceiptPrinterSettings {
        ReceiptPrinterSettings {
            enabled: true,
            protocol,
            characters_per_line: 32,
            ..Default::default()
        }
    }

    fn contains(haystack: &[u8], needle: &[u8]) -> bool {
        haystack.windows(needle.len()).any(|window| window == needle)
    }

    #[test]
    fn wraps_at_spaces_and_splits_long_words() {
        assert_eq!(wrap("Kaffee Crema gross mit Hafermilch", 16), vec!["Kaffee Crema", "gross mit", "Hafermilch"]);
        assert_eq!(wrap("Donaudampfschifffahrt", 8), vec!["Donaudam", "pfschiff", "fahrt"]);
        assert_eq!(wrap("", 8), vec![""]);
    }

    #[test]
    fn leading_spaces_indent_every_line() {
        assert_eq!(wrap("  Rabatt -10 % statt 12.50", 12), vec!["  Rabatt -10", "  % statt", "  12.50"]);
    }

    #[test]
    fn columns_put_the_right_part_flush_right() {
        assert_eq!(columns("Total", "12.50", 16), vec!["Total      12.50"]);
        assert_eq!(columns("", "12.50", 8), vec!["   12.50"]);
        assert_eq!(
            columns("Sehr langer Artikelname", "1'250.00", 16),
            vec!["Sehr langer", "Artikelname", "        1'250.00"]
        );
    }

    #[test]
    fn large_text_uses_half_the_width() {
        let document = ReceiptDocument {
            lines: vec![ReceiptLine::Columns {
                left: "Total".into(),
                right: "12.50".into(),
                bold: false,
                large: true,
            }],
        };
        let out = render(&document, &settings(PrinterProtocol::EscPos), false).unwrap();
        assert!(contains(&out, b"Total      12.50\n"));
    }

    #[test]
    fn escpos_receipt_starts_with_code_page_and_ends_with_cut() {
        let document = ReceiptDocument { lines: vec![ReceiptLine::Separator] };
        let out = render(&document, &settings(PrinterProtocol::EscPos), false).unwrap();
        assert!(out.starts_with(&[0x1B, b'@', 0x1B, b't', 2]));
        assert!(out.ends_with(&[0x1D, b'V', 66, 0]));
        assert!(contains(&out, &[b'-'; 32]));
    }

    #[test]
    fn drawer_opens_before_the_receipt_is_printed() {
        let document = ReceiptDocument {
            lines: vec![ReceiptLine::Text { text: "Hallo".into(), align: Align::Left, bold: false, large: false }],
        };
        let mut star = settings(PrinterProtocol::StarLine);
        star.drawer_pin = DrawerPin::Pin5;
        let out = render(&document, &star, true).unwrap();
        assert!(out.starts_with(&[0x1B, b'@', 0x1B, 0x1D, b't', 4, 0x1A]));

        let out = render(&document, &settings(PrinterProtocol::EscPos), true).unwrap();
        assert!(out.starts_with(&[0x1B, b'@', 0x1B, b't', 2, 0x1B, b'p', 0, 25, 250]));
    }

    #[test]
    fn lays_out_the_lines_the_printer_prints() {
        let document = ReceiptDocument {
            lines: vec![
                ReceiptLine::Text { text: "Quittung".into(), align: Align::Center, bold: true, large: true },
                ReceiptLine::Columns { left: "Kaffee Crema gross".into(), right: "4.50 €".into(), bold: false, large: false },
                ReceiptLine::Separator,
                ReceiptLine::Feed,
            ],
        };
        let mut narrow = settings(PrinterProtocol::EscPos);
        narrow.characters_per_line = 24;
        let text = |text: &str, align, bold, large| PrintedLine::Text { text: text.into(), align, bold, large };
        assert_eq!(
            lay_out(&document, &narrow).unwrap(),
            vec![
                text("Quittung", Align::Center, true, true),
                text("Kaffee Crema gross", Align::Left, false, false),
                text("                4.50 EUR", Align::Left, false, false),
                text(&"-".repeat(24), Align::Left, false, false),
                text("", Align::Left, false, false),
            ]
        );
    }

    #[test]
    fn images_are_checked_and_skipped_on_star_printers() {
        let image = |data: Vec<u8>| ReceiptDocument {
            lines: vec![ReceiptLine::Image { width: 16, height: 2, data }],
        };
        let raster = [0x1D, b'v', b'0', 0, 2, 0, 2, 0, 0xFF, 0x00, 0x0F, 0xF0];
        let out = render(&image(vec![0xFF, 0x00, 0x0F, 0xF0]), &settings(PrinterProtocol::EscPos), false).unwrap();
        assert!(contains(&out, &raster));

        let star = settings(PrinterProtocol::StarLine);
        let out = render(&image(vec![0xFF, 0x00, 0x0F, 0xF0]), &star, false).unwrap();
        assert!(!contains(&out, &raster[..3]));
        assert!(lay_out(&image(vec![0xFF, 0x00, 0x0F, 0xF0]), &star).unwrap().is_empty());

        assert!(render(&image(vec![0xFF]), &settings(PrinterProtocol::EscPos), false).is_err());
    }
}
