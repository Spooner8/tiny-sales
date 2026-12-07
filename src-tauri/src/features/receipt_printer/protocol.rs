//! The printer commands of the two command sets.

use super::model::{Align, DrawerPin, PrinterProtocol};

const ESC: u8 = 0x1B;
const GS: u8 = 0x1D;
pub const LF: u8 = 0x0A;

/// Resets the printer and selects the character table (see `codepage`).
pub fn init(protocol: PrinterProtocol) -> Vec<u8> {
    match protocol {
        // ESC t 2: PC850, the same number on all ESC/POS printers.
        PrinterProtocol::EscPos => vec![ESC, b'@', ESC, b't', 2],
        // ESC GS t 4: code page 858.
        PrinterProtocol::StarLine => vec![ESC, b'@', ESC, GS, b't', 4],
    }
}

pub fn align(protocol: PrinterProtocol, align: Align) -> Vec<u8> {
    let n = match align {
        Align::Left => 0,
        Align::Center => 1,
        Align::Right => 2,
    };
    match protocol {
        PrinterProtocol::EscPos => vec![ESC, b'a', n],
        PrinterProtocol::StarLine => vec![ESC, GS, b'a', n],
    }
}

pub fn bold(protocol: PrinterProtocol, on: bool) -> Vec<u8> {
    match protocol {
        PrinterProtocol::EscPos => vec![ESC, b'E', u8::from(on)],
        PrinterProtocol::StarLine => vec![ESC, if on { b'E' } else { b'F' }],
    }
}

/// Double width and height.
pub fn large(protocol: PrinterProtocol, on: bool) -> Vec<u8> {
    match protocol {
        PrinterProtocol::EscPos => vec![GS, b'!', if on { 0x11 } else { 0x00 }],
        PrinterProtocol::StarLine => {
            let n = u8::from(on);
            vec![ESC, b'i', n, n]
        }
    }
}

/// Feeds the last line past the cutter and cuts, leaving a small hinge.
pub fn cut(protocol: PrinterProtocol) -> Vec<u8> {
    match protocol {
        // GS V 66 0: feed to the cutting position, then partial cut.
        PrinterProtocol::EscPos => vec![GS, b'V', 66, 0],
        // ESC d 3: feed to the cutting position, then partial cut.
        PrinterProtocol::StarLine => vec![ESC, b'd', 3],
    }
}

/// Feeds the last line far enough to tear the paper off by hand.
pub fn tear_off_feed() -> Vec<u8> {
    vec![LF; 5]
}

/// Sends a pulse to the drawer kick-out connector.
pub fn open_drawer(protocol: PrinterProtocol, pin: DrawerPin) -> Vec<u8> {
    match protocol {
        // ESC p m t1 t2: pulse on pin 2 (m = 0) or 5 (m = 1), 50 ms on, 500 ms off.
        PrinterProtocol::EscPos => {
            let m = match pin {
                DrawerPin::Pin2 => 0,
                DrawerPin::Pin5 => 1,
            };
            vec![ESC, b'p', m, 25, 250]
        }
        // BEL drives external device 1, SUB device 2.
        PrinterProtocol::StarLine => match pin {
            DrawerPin::Pin2 => vec![0x07],
            DrawerPin::Pin5 => vec![0x1A],
        },
    }
}

/// Only ESC/POS gets pictures: Star Line Mode has no raster command this
/// app supports, so the logo is left out there.
pub fn prints_images(protocol: PrinterProtocol) -> bool {
    protocol == PrinterProtocol::EscPos
}

/// A raster picture (GS v 0, ESC/POS).
pub fn raster_image(width: u16, height: u16, data: &[u8]) -> Vec<u8> {
    let bytes_per_row = width.div_ceil(8);
    let mut out = vec![GS, b'v', b'0', 0];
    out.extend_from_slice(&bytes_per_row.to_le_bytes());
    out.extend_from_slice(&height.to_le_bytes());
    out.extend_from_slice(data);
    out
}
