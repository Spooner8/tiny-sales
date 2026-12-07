//! Text for the printer's character table. Both command sets are switched to
//! code page 850 (ESC/POS) or 858 (Star), which differ only in byte 0xD5
//! (dotless i or euro sign); that byte is never sent, so either decodes the
//! same.

/// Characters of bytes 0x80..=0xFF in code page 850.
const CP850_HIGH: [char; 128] = [
    '\u{00c7}', '\u{00fc}', '\u{00e9}', '\u{00e2}', '\u{00e4}', '\u{00e0}', '\u{00e5}', '\u{00e7}',
    '\u{00ea}', '\u{00eb}', '\u{00e8}', '\u{00ef}', '\u{00ee}', '\u{00ec}', '\u{00c4}', '\u{00c5}',
    '\u{00c9}', '\u{00e6}', '\u{00c6}', '\u{00f4}', '\u{00f6}', '\u{00f2}', '\u{00fb}', '\u{00f9}',
    '\u{00ff}', '\u{00d6}', '\u{00dc}', '\u{00f8}', '\u{00a3}', '\u{00d8}', '\u{00d7}', '\u{0192}',
    '\u{00e1}', '\u{00ed}', '\u{00f3}', '\u{00fa}', '\u{00f1}', '\u{00d1}', '\u{00aa}', '\u{00ba}',
    '\u{00bf}', '\u{00ae}', '\u{00ac}', '\u{00bd}', '\u{00bc}', '\u{00a1}', '\u{00ab}', '\u{00bb}',
    '\u{2591}', '\u{2592}', '\u{2593}', '\u{2502}', '\u{2524}', '\u{00c1}', '\u{00c2}', '\u{00c0}',
    '\u{00a9}', '\u{2563}', '\u{2551}', '\u{2557}', '\u{255d}', '\u{00a2}', '\u{00a5}', '\u{2510}',
    '\u{2514}', '\u{2534}', '\u{252c}', '\u{251c}', '\u{2500}', '\u{253c}', '\u{00e3}', '\u{00c3}',
    '\u{255a}', '\u{2554}', '\u{2569}', '\u{2566}', '\u{2560}', '\u{2550}', '\u{256c}', '\u{00a4}',
    '\u{00f0}', '\u{00d0}', '\u{00ca}', '\u{00cb}', '\u{00c8}', '\u{0131}', '\u{00cd}', '\u{00ce}',
    '\u{00cf}', '\u{2518}', '\u{250c}', '\u{2588}', '\u{2584}', '\u{00a6}', '\u{00cc}', '\u{2580}',
    '\u{00d3}', '\u{00df}', '\u{00d4}', '\u{00d2}', '\u{00f5}', '\u{00d5}', '\u{00b5}', '\u{00fe}',
    '\u{00de}', '\u{00da}', '\u{00db}', '\u{00d9}', '\u{00fd}', '\u{00dd}', '\u{00af}', '\u{00b4}',
    '\u{00ad}', '\u{00b1}', '\u{2017}', '\u{00be}', '\u{00b6}', '\u{00a7}', '\u{00f7}', '\u{00b8}',
    '\u{00b0}', '\u{00a8}', '\u{00b7}', '\u{00b9}', '\u{00b3}', '\u{00b2}', '\u{25a0}', '\u{00a0}',
];

/// The byte that differs between code pages 850 and 858.
const AMBIGUOUS_BYTE: u8 = 0xD5;

fn byte_of(c: char) -> Option<u8> {
    if (' '..='~').contains(&c) {
        return Some(c as u8);
    }
    CP850_HIGH
        .iter()
        .position(|&high| high == c)
        .map(|index| 0x80 + index as u8)
        .filter(|&byte| byte != AMBIGUOUS_BYTE)
}

/// `text` with only characters the printer can show, one per column, so
/// the layout can count them. Control characters become spaces: they would
/// otherwise be taken as printer commands.
pub fn printable(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if byte_of(c).is_some() {
            out.push(c);
            continue;
        }
        match c {
            '\u{2212}' | '\u{2013}' | '\u{2014}' | '\u{2010}' | '\u{2011}' => out.push('-'),
            '\u{2018}' | '\u{2019}' | '\u{201a}' | '\u{2032}' => out.push('\''),
            '\u{201c}' | '\u{201d}' | '\u{201e}' => out.push('"'),
            '\u{2026}' => out.push_str("..."),
            '\u{20ac}' => out.push_str("EUR"),
            '\u{0131}' => out.push('i'),
            '\u{2009}' | '\u{202f}' => out.push(' '),
            c if c.is_control() || c.is_whitespace() => out.push(' '),
            _ => out.push('?'),
        }
    }
    out
}

/// Bytes of text that went through [`printable`].
pub fn encode(text: &str) -> Vec<u8> {
    text.chars().map(|c| byte_of(c).unwrap_or(b'?')).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn umlauts_map_to_code_page_850() {
        assert_eq!(encode(&printable("äöüÄÖÜéèàç")), vec![0x84, 0x94, 0x81, 0x8E, 0x99, 0x9A, 0x82, 0x8A, 0x85, 0x87]);
    }

    #[test]
    fn control_characters_never_reach_the_printer() {
        assert_eq!(printable("a\x1b@b\nc\td"), "a @b c d");
    }

    #[test]
    fn unsupported_characters_are_replaced() {
        assert_eq!(printable("−20 % · 1’234.50 €"), "-20 % · 1'234.50 EUR");
        assert_eq!(printable("ı✓"), "i?");
        assert!(!encode(&printable("ı€")).contains(&AMBIGUOUS_BYTE));
    }
}
