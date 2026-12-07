//! Reading and writing the Excel files of the import. An imported file must
//! keep the layout of the exported template exactly: a file of a different
//! layout could otherwise be taken over with its values in the wrong fields.

use std::collections::HashMap;
use std::path::Path;

use calamine::{open_workbook_auto, Data, Reader};
use rust_xlsxwriter::{Color, Format, Workbook, Worksheet, XlsxError};

use crate::error::AppError;

/// One filled row of a sheet.
#[derive(Debug)]
pub struct SheetRow {
    /// Row number as Excel shows it.
    pub number: u32,
    cells: HashMap<String, String>,
}

impl SheetRow {
    /// The trimmed content of a column.
    pub fn text(&self, header: &str) -> &str {
        self.cells.get(header).map_or("", String::as_str)
    }

    /// The content of a column, None if empty.
    pub fn optional(&self, header: &str) -> Option<String> {
        Some(self.text(header).to_string()).filter(|text| !text.is_empty())
    }
}

/// Reads the rows of a sheet. Its header row must be exactly `template`,
/// the columns of the exported file: starting in A1, same names, same order,
/// none missing and none added, and no values outside these columns.
/// `computed` columns are part of the template but only show something
/// (e.g. a formula) and aren't read. Rows without anything in the other
/// columns are skipped.
pub fn read_sheet(
    path: &Path,
    sheet: &str,
    template: &[&str],
    computed: &[&str],
) -> Result<Vec<SheetRow>, AppError> {
    let mut workbook = open_workbook_auto(path).map_err(|err| {
        AppError::Validation(format!(
            "Die Datei konnte nicht gelesen werden ({err}). Ist sie vielleicht noch in Excel oder LibreOffice geöffnet?"
        ))
    })?;
    let range = workbook.worksheet_range(sheet).map_err(|_| {
        not_the_template(format!("Das Tabellenblatt «{sheet}» fehlt."))
    })?;
    let (first_row, first_column) = range.start().unwrap_or((0, 0));
    if (first_row, first_column) != (0, 0) {
        return Err(not_the_template(format!(
            "Im Tabellenblatt «{sheet}» beginnt die Tabelle nicht in Zelle A1."
        )));
    }

    let mut rows = range.rows();
    let file_headers: Vec<String> = rows.next().unwrap_or_default().iter().map(cell_text).collect();
    check_headers(sheet, &file_headers, template)?;

    let mut result = Vec::new();
    for (index, row) in rows.enumerate() {
        // +1 for the header row, +1 because Excel counts from 1.
        let number = index as u32 + 2;
        if let Some(column) = row.iter().skip(template.len()).position(|cell| !cell_text(cell).is_empty()) {
            return Err(not_the_template(format!(
                "Zeile {number} hat einen Wert in Spalte {}, die nicht zur Vorlage gehört.",
                column_letter(template.len() + column)
            )));
        }
        let cells: HashMap<String, String> = template
            .iter()
            .zip(row)
            .filter(|(header, _)| !computed.contains(header))
            .map(|(header, cell)| (header.to_string(), cell_text(cell)))
            .filter(|(_, text)| !text.is_empty())
            .collect();
        if !cells.is_empty() {
            result.push(SheetRow { number, cells });
        }
    }
    Ok(result)
}

/// The header row of a sheet, e.g. to see how many repeated columns a file
/// has before reading it with `read_sheet`.
pub fn read_headers(path: &Path, sheet: &str) -> Result<Vec<String>, AppError> {
    let mut workbook = open_workbook_auto(path).map_err(|err| {
        AppError::Validation(format!(
            "Die Datei konnte nicht gelesen werden ({err}). Ist sie vielleicht noch in Excel oder LibreOffice geöffnet?"
        ))
    })?;
    let range = workbook
        .worksheet_range(sheet)
        .map_err(|_| not_the_template(format!("Das Tabellenblatt «{sheet}» fehlt.")))?;
    Ok(range.rows().next().unwrap_or_default().iter().map(cell_text).collect())
}

fn check_headers(sheet: &str, file_headers: &[String], template: &[&str]) -> Result<(), AppError> {
    let columns = file_headers.len().max(template.len());
    for column in 0..columns {
        let found = file_headers.get(column).map_or("", String::as_str);
        let expected = template.get(column).copied().unwrap_or("");
        if found == expected {
            continue;
        }
        let letter = column_letter(column);
        let problem = match (found.is_empty(), expected.is_empty()) {
            (true, false) => format!("In Spalte {letter} fehlt die Überschrift «{expected}»."),
            (false, true) => format!("Spalte {letter} «{found}» gehört nicht zur Vorlage."),
            _ => format!("Spalte {letter} heisst «{found}», erwartet wird «{expected}»."),
        };
        return Err(not_the_template(format!("Tabellenblatt «{sheet}»: {problem}")));
    }
    Ok(())
}

fn not_the_template(problem: String) -> AppError {
    AppError::Validation(format!(
        "Die Datei entspricht nicht der Exportvorlage, es wurde nichts übernommen. {problem} \
         Bitte eine aus dem Programm exportierte Datei verwenden und keine Spalten umbenennen, verschieben, löschen oder hinzufügen."
    ))
}

/// Column name as Excel shows it: 0 → A, 25 → Z, 26 → AA.
pub fn column_letter(index: usize) -> String {
    let mut index = index + 1;
    let mut letters = Vec::new();
    while index > 0 {
        let rest = (index - 1) % 26;
        letters.push((b'A' + rest as u8) as char);
        index = (index - 1) / 26;
    }
    letters.iter().rev().collect()
}

fn cell_text(cell: &Data) -> String {
    match cell {
        Data::Empty => String::new(),
        // Excel stores every number as a float: 8000 must not become "8000.0".
        Data::Float(value) if value.fract() == 0.0 && value.abs() < 1e15 => format!("{}", *value as i64),
        Data::Bool(value) => (if *value { "Ja" } else { "Nein" }).to_string(),
        other => other.to_string().trim().to_string(),
    }
}

/// Parses an amount like "12.50", "12,5" or "1'234" into Rappen.
pub fn parse_chf(text: &str) -> Option<i64> {
    let text = text.replace('\'', "").replace(',', ".");
    let (francs, rappen) = text.split_once('.').unwrap_or((&text, ""));
    if francs.is_empty() || !francs.bytes().all(|b| b.is_ascii_digit()) || !rappen.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    // Rounded, since Excel can store 27.9 as 27.900000000000002.
    let value: f64 = text.parse().ok()?;
    let cents = (value * 100.0).round();
    (cents < 1e15).then_some(cents as i64)
}

/// A whole number of at least 0; empty counts as 0.
pub fn parse_count(text: &str) -> Option<i64> {
    if text.is_empty() {
        return Some(0);
    }
    text.parse().ok().filter(|count| *count >= 0)
}

/// A percentage from 0 to 100; empty counts as 0.
pub fn parse_percent(text: &str) -> Option<f64> {
    if text.is_empty() {
        return Some(0.0);
    }
    text.replace(',', ".").parse().ok().filter(|percent| (0.0..=100.0).contains(percent))
}

/// "Ja" or "Nein"; empty counts as `default`.
pub fn parse_flag(text: &str, default: bool) -> Option<bool> {
    match text.to_lowercase().as_str() {
        "" => Some(default),
        "ja" => Some(true),
        "nein" => Some(false),
        _ => None,
    }
}

pub fn flag_text(value: bool) -> &'static str {
    if value { "Ja" } else { "Nein" }
}

/// Numbers that must stay exactly as typed, e.g. phone numbers with their
/// leading zero, are stored as text.
pub fn text_format() -> Format {
    Format::new().set_num_format("@")
}

/// Writes the header row: required columns stand out, and it stays in view.
pub fn write_headers(sheet: &mut Worksheet, headers: &[(&str, bool, f64)]) -> Result<(), XlsxError> {
    let required = Format::new().set_bold().set_background_color(Color::RGB(0xF7C6DF));
    let optional = Format::new().set_bold().set_background_color(Color::RGB(0xE6E6E6));
    for (column, (header, is_required, width)) in headers.iter().enumerate() {
        let format = if *is_required { &required } else { &optional };
        sheet.write_string_with_format(0, column as u16, *header, format)?;
        sheet.set_column_width(column as u16, *width)?;
    }
    sheet.set_freeze_panes(1, 0)?;
    Ok(())
}

/// Adds the sheet with the instructions.
pub fn write_notes(workbook: &mut Workbook, notes: &[&str]) -> Result<(), XlsxError> {
    let sheet = workbook.add_worksheet();
    sheet.set_name("Hinweise")?;
    sheet.set_column_width(0, 110)?;
    let wrap = Format::new().set_text_wrap();
    for (row, note) in notes.iter().enumerate() {
        sheet.write_string_with_format(row as u32, 0, *note, &wrap)?;
    }
    Ok(())
}

pub fn save(mut workbook: Workbook, path: &Path) -> Result<(), AppError> {
    workbook.save(path).map_err(|err| {
        AppError::Config(format!(
            "Die Excel-Datei konnte nicht gespeichert werden ({err}). Ist sie vielleicht noch in Excel oder LibreOffice geöffnet?"
        ))
    })
}

pub fn build_error(err: XlsxError) -> AppError {
    AppError::Config(format!("Die Excel-Datei konnte nicht erstellt werden: {err}"))
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// A file as a user could have edited it; every cell as text.
    pub fn write_test_file(path: &Path, sheet_name: &str, headers: &[&str], rows: &[Vec<&str>]) {
        let mut workbook = Workbook::new();
        let sheet = workbook.add_worksheet();
        sheet.set_name(sheet_name).unwrap();
        for (column, header) in headers.iter().enumerate() {
            sheet.write_string(0, column as u16, *header).unwrap();
        }
        for (row, cells) in rows.iter().enumerate() {
            for (column, cell) in cells.iter().enumerate() {
                sheet.write_string(row as u32 + 1, column as u16, *cell).unwrap();
            }
        }
        workbook.save(path).unwrap();
    }

    fn read(path: &Path, headers: &[&str], rows: &[Vec<&str>]) -> Result<Vec<SheetRow>, AppError> {
        write_test_file(path, "Blatt", headers, rows);
        read_sheet(path, "Blatt", &["A", "B", "C"], &["C"])
    }

    #[test]
    fn only_the_exact_template_is_read() {
        let dir = std::env::temp_dir().join(format!("tiny-sales-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("datei.xlsx");

        let rows = read(&path, &["A", "B", "C"], &[vec!["1", "", "3"], vec!["", "", "nur berechnet"], vec!["", "2"]]).unwrap();
        assert_eq!(rows.iter().map(|r| r.number).collect::<Vec<_>>(), vec![2, 4]);
        assert_eq!((rows[0].text("A"), rows[0].text("B"), rows[0].text("C")), ("1", "", ""));

        for (headers, rows, problem) in [
            (vec!["A", "C", "B"], vec![], "Spalte B heisst «C», erwartet wird «B»"),
            (vec!["A", "B"], vec![], "In Spalte C fehlt die Überschrift «C»"),
            (vec!["A", "B", "C", "D"], vec![], "Spalte D «D» gehört nicht zur Vorlage"),
            (vec!["A", "B", "C"], vec![vec!["1", "2", "3", "", "x"]], "Zeile 2 hat einen Wert in Spalte E"),
            (vec!["", "A", "B", "C"], vec![], "beginnt die Tabelle nicht in Zelle A1"),
        ] {
            let err = read(&path, &headers, &rows).unwrap_err().to_string();
            assert!(err.contains(problem), "{headers:?}: {err}");
            assert!(err.contains("entspricht nicht der Exportvorlage"), "{err}");
        }
        write_test_file(&path, "Anderes", &["A", "B", "C"], &[]);
        assert!(read_sheet(&path, "Blatt", &["A", "B", "C"], &[]).unwrap_err().to_string().contains("«Blatt» fehlt"));
        assert_eq!(column_letter(27), "AB");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_amounts() {
        assert_eq!(parse_chf("12.50"), Some(1250));
        assert_eq!(parse_chf("12,5"), Some(1250));
        assert_eq!(parse_chf("1'234"), Some(123400));
        assert_eq!(parse_chf("27.900000000000002"), Some(2790));
        assert_eq!(parse_chf("-5"), None);
        assert_eq!(parse_chf("abc"), None);
        assert_eq!(parse_chf(""), None);
    }

    #[test]
    fn parses_counts_percents_and_flags() {
        assert_eq!(parse_count(""), Some(0));
        assert_eq!(parse_count("7"), Some(7));
        assert_eq!(parse_count("-1"), None);
        assert_eq!(parse_percent("12,5"), Some(12.5));
        assert_eq!(parse_percent("101"), None);
        assert_eq!(parse_flag("JA", false), Some(true));
        assert_eq!(parse_flag("", true), Some(true));
        assert_eq!(parse_flag("vielleicht", true), None);
    }

    #[test]
    fn reads_numbers_like_they_look_and_skips_empty_rows() {
        let path = std::env::temp_dir().join(format!("tiny-sales-test-{}.xlsx", uuid::Uuid::new_v4()));
        let mut workbook = Workbook::new();
        let sheet = workbook.add_worksheet();
        sheet.set_name("Test").unwrap();
        sheet.write_string(0, 0, "PLZ").unwrap();
        sheet.write_number(1, 0, 8000.0).unwrap();
        sheet.write_string(3, 0, " 3000 ").unwrap();
        workbook.save(&path).unwrap();

        let rows = read_sheet(&path, "Test", &["PLZ"], &[]).unwrap();
        assert_eq!(rows.iter().map(|r| (r.number, r.text("PLZ"))).collect::<Vec<_>>(), vec![(2, "8000"), (4, "3000")]);
        let _ = std::fs::remove_file(&path);
    }
}
