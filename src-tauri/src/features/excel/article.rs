//! Export and import of articles. A row is one article you can sell, with
//! its own number and stock. Its finishings aren't part of the file and stay
//! as they are. Variants of one product refer to one of its articles in
//! «Variante von» and pick their options from the option groups.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use rust_xlsxwriter::{DataValidation, Format, Formula, Workbook, XlsxError};
use sqlx::SqlitePool;

use crate::error::AppError;
use crate::features::article::model::{
    variant_name, Article, ArticleOption, BaseOffer, NewArticle, UpdateArticle, VariantAssignment, VariantTarget,
};
use crate::features::article::repository::ArticleRepository;
use crate::features::article::service::random_code;
use crate::features::invoice::qr_bill::format_amount;
use crate::features::option_group::model::OptionGroup;
use crate::features::option_group::repository::OptionGroupRepository;
use crate::features::product_group::model::ProductGroup;
use crate::features::product_group::repository::ProductGroupRepository;
use crate::features::product_subgroup::model::ProductSubgroup;
use crate::features::product_subgroup::repository::ProductSubgroupRepository;

use super::model::{ImportChange, ImportPreview, ImportResult, ImportRowError};
use super::workbook::{self, column_letter, flag_text, SheetRow};

const SHEET: &str = "Artikel";
const LEGEND_SHEET: &str = "Warenuntergruppen";
const OPTIONS_SHEET: &str = "Optionen";

const CODE: &str = "Art-Nr.";
const NAME: &str = "Name";
const FULL_NAME: &str = "Name mit Optionen (automatisch)";
const VARIANT_OF: &str = "Variante von (Art-Nr.)";
const SUBGROUP_ID: &str = "Warenuntergruppe-ID";
const SUBGROUP_NAME: &str = "Warenuntergruppe (automatisch)";
const INTERNAL_NUMBER: &str = "Interne Nr.";
const DESCRIPTION: &str = "Beschreibung";
const PRICE: &str = "Preis (CHF)";
const STOCK: &str = "Bestand";
const DISCOUNT: &str = "Aktions-Rabatt (%)";
const ACTIVE: &str = "Aktiv";
const DISCONTINUED: &str = "Auslaufend";
const FINISHING: &str = "Veredelung";
const ORDERABLE: &str = "Bestellbar (Basisartikel)";
const ON_ORDER: &str = "Auf Bestellung (Basisartikel)";

/// The fixed columns of the exported file, which an imported one must keep.
/// The option columns follow; more of them may be added at the end.
const FIXED: [&str; 16] = [
    CODE,
    NAME,
    FULL_NAME,
    VARIANT_OF,
    SUBGROUP_ID,
    SUBGROUP_NAME,
    INTERNAL_NUMBER,
    DESCRIPTION,
    PRICE,
    STOCK,
    DISCOUNT,
    ACTIVE,
    DISCONTINUED,
    FINISHING,
    ORDERABLE,
    ON_ORDER,
];
const FIRST_OPTION_COLUMN: usize = FIXED.len();
/// Option columns of an export, even if no article needs as many.
const MIN_OPTION_COLUMNS: usize = 3;

/// Rows prepared with dropdowns and the automatic columns, for adding articles.
const ROWS_FOR_NEW_ARTICLES: u32 = 1000;

const NOTES: [&str; 15] = [
    "Artikel importieren und anpassen",
    "Zeile ohne Art-Nr.: ein neuer Artikel, die Nummer vergibt das Programm. Zeile mit Art-Nr.: dieser Artikel wird angepasst.",
    "Pflichtfelder (rosa): Name, Warenuntergruppe-ID und Preis. Die Warengruppe ergibt sich aus der Untergruppe.",
    "Die IDs stehen im Tabellenblatt «Warenuntergruppen». Die Spalten mit «(automatisch)» dienen nur zur Kontrolle und werden nicht importiert.",
    "Der Preis ist der Grundpreis ohne Veredelungen und ohne Aktion. Veredelungen werden hier nicht bearbeitet und bleiben unverändert.",
    "Varianten: Die Optionen werden aus der Liste gewählt (Tabellenblatt «Optionen», z.B. «Farbe: Rot»; das Blatt ist nur die Auswahlliste und wird nicht importiert). Variantengruppen und Werte werden im Programm oder in ihrer eigenen Excel-Datei erfasst. Braucht ein Artikel mehr Optionen, am Ende weitere Spalten «Option 4», «Option 5» usw. anhängen.",
    "Bei Varianten steht in «Name» der Name ohne Optionen (z.B. Arden); das Programm hängt die Optionen an (Arden - Schwarz / M), siehe «Name mit Optionen (automatisch)». Alle Varianten eines Produkts haben denselben Namen ohne Optionen und dieselben Variantengruppen in derselben Reihenfolge; ein geänderter Name und eine geänderte Reihenfolge gelten für alle, auch für Varianten, die nicht in der Datei stehen.",
    "«Variante von» enthält die Art-Nr. eines Artikels des Produkts; der Export trägt den Stammartikel ein: den Basisartikel, sonst den ersten Artikel des Produkts. Für eine weitere Variante eine Zeile kopieren, Art-Nr. leeren und die Optionen ändern; ist «Variante von» ausgefüllt, darf «Name» leer bleiben.",
    "Basisartikel: Ein Artikel des Produkts ohne Optionen (mit «Variante von», aber leeren Options-Spalten) heisst wie das Produkt, z.B. Arden. Er dient z.B. in Aufträgen für Spezialanfertigungen. Ein Produkt hat höchstens einen Basisartikel, und er hat nie Bestand (Bestand wird als 0 übernommen).",
    "Bestellbar und Auf Bestellung gelten nur in der Zeile des Basisartikels: Bestellbar Ja/Nein (leer = Nein), und in «Auf Bestellung» die Werte, in denen er bestellt werden kann, z.B. «Grösse: XS, S, M; Textilfarbe: Violett, Grau»; «Grösse: *» steht für alle Werte. Nur Variantengruppen des Produkts; ist er bestellbar, braucht jede davon mindestens einen Wert. Bei Varianten bleiben beide Spalten leer.",
    "Neues Produkt nur aus neuen Zeilen: «Variante von» leer lassen; Zeilen mit gleichem Namen werden zu einem Produkt, eine davon ohne Optionen wird der Basisartikel. Einzelne Artikel zusammenführen: bei den übrigen die Art-Nr. des einen in «Variante von» eintragen und Optionen wählen; die Zeile des einen ohne Optionen macht ihn zum Basisartikel. «Variante von» und Optionen leeren löst eine Variante aus ihrem Produkt; der Basisartikel bleibt immer ohne Optionen in seinem Produkt.",
    "Leeres Feld: Bestand und Aktions-Rabatt zählen als 0, Aktiv als Ja, Auslaufend und Veredelung als Nein, die übrigen Angaben werden geleert.",
    "Der Bestand wird auf den Wert in der Datei gesetzt. Verkäufe seit dem Export sind darin nicht enthalten: Exportieren Sie frisch, bevor Sie den Bestand anpassen.",
    "Artikel werden nie gelöscht. Eine fehlende Zeile lässt den Artikel unverändert; zum Ausblenden «Aktiv» auf Nein setzen.",
    "Vor dem Übernehmen zeigt das Programm alle Änderungen. Enthält die Datei einen Fehler oder weicht sie von dieser Vorlage ab, wird nichts übernommen.",
];

fn option_header(number: usize) -> String {
    format!("Option {number}")
}

/// All columns of a file with the given number of option columns.
fn template(option_columns: usize) -> Vec<String> {
    FIXED.iter().map(|h| h.to_string()).chain((1..=option_columns).map(option_header)).collect()
}

pub async fn export(pool: &SqlitePool, path: &Path) -> Result<(), AppError> {
    let articles = ArticleRepository::list(pool).await?;
    let groups = ProductGroupRepository::list(pool).await?;
    let subgroups = ProductSubgroupRepository::list(pool).await?;
    let option_groups = OptionGroupRepository::list(pool).await?;
    let workbook = build_workbook(&articles, &groups, &subgroups, &option_groups).map_err(workbook::build_error)?;
    workbook::save(workbook, path)
}

/// An option as the file writes it, e.g. "Farbe: Rot".
fn option_text(group: &str, value: &str) -> String {
    format!("{group}: {value}")
}

fn build_workbook(
    articles: &[Article],
    groups: &[ProductGroup],
    subgroups: &[ProductSubgroup],
    option_groups: &[OptionGroup],
) -> Result<Workbook, XlsxError> {
    let mut workbook = Workbook::new();
    let group_names: HashMap<i64, &str> = groups.iter().map(|g| (g.id, g.name.as_str())).collect();
    let subgroup_label = |id: i64| {
        subgroups.iter().find(|s| s.id == id).map_or(String::new(), |s| {
            format!("{} / {}", group_names.get(&s.product_group_id).copied().unwrap_or(""), s.name)
        })
    };
    let option_columns = articles.iter().map(|a| a.options.len()).max().unwrap_or(0).max(MIN_OPTION_COLUMNS);
    let headers = template(option_columns);
    let option_column = |index: usize| (FIRST_OPTION_COLUMN + index) as u16;

    let sheet = workbook.add_worksheet();
    sheet.set_name(SHEET)?;
    let widths = [12.0, 26.0, 34.0, 14.0, 20.0, 34.0, 14.0, 34.0, 12.0, 10.0, 17.0, 8.0, 11.0, 11.0, 14.0, 44.0];
    let required = [NAME, SUBGROUP_ID, PRICE];
    let header_cells: Vec<(&str, bool, f64)> = headers
        .iter()
        .enumerate()
        .map(|(i, h)| (h.as_str(), required.contains(&h.as_str()), widths.get(i).copied().unwrap_or(20.0)))
        .collect();
    workbook::write_headers(sheet, &header_cells)?;
    let text = workbook::text_format();
    let amount = Format::new().set_num_format("0.00");
    // Also for rows added in Excel: a number like 00123 keeps its zeros.
    for column in [0, 1, 3, 6, 7, 15] {
        sheet.set_column_format(column, &text)?;
    }
    for index in 0..option_columns {
        sheet.set_column_format(option_column(index), &text)?;
    }
    sheet.set_column_format(8, &amount)?;

    for (index, article) in articles.iter().enumerate() {
        let row = index as u32 + 1;
        sheet.write_string_with_format(row, 0, &article.code, &text)?;
        // For a variant the name without options; the options are added to it.
        let name = article.variant_base_name.as_deref().unwrap_or(&article.name);
        sheet.write_string_with_format(row, 1, name, &text)?;
        sheet.write_string_with_format(row, 3, article.variant_origin_code.as_deref().unwrap_or(""), &text)?;
        sheet.write_number(row, 4, article.product_subgroup_id as f64)?;
        sheet.write_string_with_format(row, 6, article.internal_number.as_deref().unwrap_or(""), &text)?;
        sheet.write_string_with_format(row, 7, article.description.as_deref().unwrap_or(""), &text)?;
        sheet.write_number_with_format(row, 8, article.price_cents as f64 / 100.0, &amount)?;
        sheet.write_number(row, 9, article.stock as f64)?;
        sheet.write_number(row, 10, article.discount_percent)?;
        sheet.write_string(row, 11, flag_text(article.active))?;
        sheet.write_string(row, 12, flag_text(article.discontinued))?;
        sheet.write_string(row, 13, flag_text(article.is_finishing))?;
        // Only the base article's row says how the product is ordered.
        if article.variant_group_id.is_some() && article.options.is_empty() {
            sheet.write_string(row, 14, flag_text(article.base_orderable))?;
            sheet.write_string_with_format(row, 15, on_order_text(&article.base_offered_options), &text)?;
        }
        for (index, option) in article.options.iter().enumerate() {
            let cell = option_text(&option.option_group_name, &option.value);
            sheet.write_string_with_format(row, option_column(index), cell, &text)?;
        }
    }

    // The automatic columns, also for rows added in Excel: the full name as
    // the program builds it, and which subgroup an ID stands for.
    let last_row = articles.len() as u32 + ROWS_FOR_NEW_ARTICLES;
    for row in 1..=last_row {
        let r = row + 1;
        let options: String = (0..option_columns)
            .map(|index| {
                let c = column_letter(FIRST_OPTION_COLUMN + index);
                let separator = if index == 0 { " - " } else { " / " };
                format!("&IF({c}{r}=\"\",\"\",\"{separator}\"&IFERROR(TRIM(MID({c}{r},FIND(\":\",{c}{r})+1,999)),{c}{r}))")
            })
            .collect();
        let full_name = format!("=IF(B{r}=\"\",\"\",B{r}{options})");
        let result = articles.get(row as usize - 1).map_or(String::new(), |a| a.name.clone());
        sheet.write_formula(row, 2, Formula::new(full_name).set_result(result))?;

        let subgroup = format!(
            "=IF(E{r}=\"\",\"\",IFERROR(VLOOKUP(E{r},{LEGEND_SHEET}!$A:$C,2,FALSE)&\" / \"&VLOOKUP(E{r},{LEGEND_SHEET}!$A:$C,3,FALSE),\"Unbekannte ID\"))"
        );
        let result = articles.get(row as usize - 1).map_or(String::new(), |a| subgroup_label(a.product_subgroup_id));
        sheet.write_formula(row, 5, Formula::new(subgroup).set_result(result))?;
    }

    let yes_no = DataValidation::new().allow_list_strings(&["Ja", "Nein"])?;
    sheet.add_data_validation(1, 11, last_row, 14, &yes_no)?;
    if !subgroups.is_empty() {
        let ids = Formula::new(format!("={LEGEND_SHEET}!$A$2:$A${}", subgroups.len() + 1));
        let id_list = DataValidation::new().allow_list_formula(ids);
        sheet.add_data_validation(1, 4, last_row, 4, &id_list)?;
    }
    let option_count: usize = option_groups.iter().map(|g| g.values.len()).sum();
    if option_count > 0 {
        let options = Formula::new(format!("={OPTIONS_SHEET}!$A$2:$A${}", option_count + 1));
        let option_list = DataValidation::new().allow_list_formula(options);
        sheet.add_data_validation(1, option_column(0), last_row, option_column(option_columns - 1), &option_list)?;
    }

    let legend = workbook.add_worksheet();
    legend.set_name(LEGEND_SHEET)?;
    workbook::write_headers(legend, &[("ID", true, 8.0), ("Warengruppe", true, 30.0), ("Warenuntergruppe", true, 30.0), (ACTIVE, true, 8.0)])?;
    let mut sorted: Vec<&ProductSubgroup> = subgroups.iter().collect();
    sorted.sort_by_key(|s| (group_names.get(&s.product_group_id).copied().unwrap_or(""), s.name.as_str()));
    for (index, subgroup) in sorted.iter().enumerate() {
        let row = index as u32 + 1;
        legend.write_number(row, 0, subgroup.id as f64)?;
        legend.write_string(row, 1, group_names.get(&subgroup.product_group_id).copied().unwrap_or(""))?;
        legend.write_string(row, 2, &subgroup.name)?;
        legend.write_string(row, 3, flag_text(subgroup.active))?;
    }

    let options_sheet = workbook.add_worksheet();
    options_sheet.set_name(OPTIONS_SHEET)?;
    workbook::write_headers(
        options_sheet,
        &[("Option", true, 30.0), ("Variantengruppe", true, 24.0), ("Wert", true, 20.0), (ACTIVE, true, 8.0)],
    )?;
    // Beside the list, which the option columns pick from, so its range stays as it is.
    options_sheet.set_column_width(5, 70.0)?;
    options_sheet.write_string_with_format(
        0,
        5,
        "Nur Auswahlliste für die Options-Spalten, wird nicht importiert. Neue Variantengruppen und Werte im Programm unter «Variantengruppen» erfassen (oder mit deren Excel-Datei) und die Artikel-Datei neu exportieren.",
        &Format::new().set_italic().set_text_wrap(),
    )?;
    let mut row = 1;
    for group in option_groups {
        for value in &group.values {
            options_sheet.write_string(row, 0, option_text(&group.name, &value.value))?;
            options_sheet.write_string(row, 1, &group.name)?;
            options_sheet.write_string(row, 2, &value.value)?;
            options_sheet.write_string(row, 3, flag_text(group.active))?;
            row += 1;
        }
    }

    workbook::write_notes(&mut workbook, &NOTES)?;
    Ok(workbook)
}

/// A checked row, before the rows are looked at together.
struct Checked<'a> {
    number: u32,
    existing: Option<&'a Article>,
    /// The Name column: for a variant the name without options.
    name: String,
    variant_of: Option<&'a Article>,
    options: Vec<ArticleOption>,
    subgroup: &'a ProductSubgroup,
    internal_number: Option<String>,
    description: Option<String>,
    price_cents: i64,
    stock: i64,
    discount_percent: f64,
    active: bool,
    discontinued: bool,
    is_finishing: bool,
    /// Only for a base article: whether it can be ordered, and in which values.
    orderable: bool,
    on_order: Vec<ArticleOption>,
}

/// Which product the variants of a file belong to.
#[derive(Clone, PartialEq)]
enum Product {
    /// Existing variants.
    Group(i64),
    /// An article on its own so far, referred to by others.
    Article(i64),
    /// New rows only, with the same name.
    Name(String),
}

/// What happens to a row's variant: its group and full name, and how the
/// preview names the product.
struct VariantPlan {
    assignment: VariantAssignment,
    full_name: String,
    product_label: String,
}

/// A checked row of the file.
enum Action {
    Create(NewArticle, Option<VariantAssignment>),
    /// Some: the variant changes (None in it: the article leaves its variants).
    Update(Box<UpdateArticle>, Option<Option<VariantAssignment>>),
}

struct Plan {
    preview: ImportPreview,
    actions: Vec<Action>,
}

/// "Farbe: Rot" as an option of the stored option groups.
fn parse_option(text: &str, option_groups: &[OptionGroup], existing: Option<&Article>) -> Result<ArticleOption, String> {
    let Some((group_name, value)) = text.split_once(':') else {
        return Err(format!("Option «{text}»: erwartet wird Variantengruppe und Wert, z.B. «Farbe: Rot»"));
    };
    let (group_name, value) = (group_name.trim(), value.trim());
    let group = option_groups
        .iter()
        .find(|g| g.name.to_lowercase() == group_name.to_lowercase())
        .ok_or_else(|| format!("Variantengruppe «{group_name}» gibt es nicht"))?;
    let stored = group
        .values
        .iter()
        .find(|v| v.value.to_lowercase() == value.to_lowercase())
        .ok_or_else(|| format!("Wert «{value}» gibt es in der Variantengruppe «{}» nicht", group.name))?;
    // Like in the app: a deactivated group is kept, but not picked anew.
    let already_used = existing.is_some_and(|a| a.options.iter().any(|o| o.option_value_id == stored.id));
    if !group.active && !already_used {
        return Err(format!("Variantengruppe «{}» ist deaktiviert", group.name));
    }
    Ok(ArticleOption {
        option_group_id: group.id,
        option_group_name: group.name.clone(),
        option_value_id: stored.id,
        value: stored.value.clone(),
    })
}

/// The values a base article is offered in, as the file writes them:
/// "Grösse: XS, S; Farbe: Violett".
fn on_order_text(options: &[ArticleOption]) -> String {
    let mut groups: Vec<(&str, Vec<&str>)> = Vec::new();
    for option in options {
        match groups.iter_mut().find(|(name, _)| *name == option.option_group_name) {
            Some((_, values)) => values.push(&option.value),
            None => groups.push((&option.option_group_name, vec![&option.value])),
        }
    }
    groups.iter().map(|(name, values)| format!("{name}: {}", values.join(", "))).collect::<Vec<_>>().join("; ")
}

/// "Grösse: XS, S; Farbe: *" as values of the stored option groups ("*":
/// all of the group's values).
fn parse_on_order(text: &str, option_groups: &[OptionGroup]) -> Result<Vec<ArticleOption>, String> {
    let mut options: Vec<ArticleOption> = Vec::new();
    for part in text.split(';').map(str::trim).filter(|p| !p.is_empty()) {
        let Some((group_name, list)) = part.split_once(':') else {
            return Err(format!("{ON_ORDER}: «{part}»: erwartet wird z.B. «Grösse: S, M; Farbe: Rot»"));
        };
        let group_name = group_name.trim();
        let group = option_groups
            .iter()
            .find(|g| g.name.to_lowercase() == group_name.to_lowercase())
            .ok_or_else(|| format!("{ON_ORDER}: Variantengruppe «{group_name}» gibt es nicht"))?;
        if options.iter().any(|o| o.option_group_id == group.id) {
            return Err(format!("{ON_ORDER}: Variantengruppe «{}» kommt mehrfach vor", group.name));
        }
        let names: Vec<&str> = list.split(',').map(str::trim).filter(|v| !v.is_empty()).collect();
        if names.is_empty() {
            return Err(format!("{ON_ORDER}: bei «{}» fehlen die Werte", group.name));
        }
        let values: Vec<_> = if names == ["*"] {
            group.values.iter().collect()
        } else {
            let mut values = Vec::with_capacity(names.len());
            for name in names {
                let value = group
                    .values
                    .iter()
                    .find(|v| v.value.to_lowercase() == name.to_lowercase())
                    .ok_or_else(|| format!("{ON_ORDER}: Wert «{name}» gibt es in «{}» nicht", group.name))?;
                if !values.iter().any(|v: &&_| std::ptr::eq(*v, value)) {
                    values.push(value);
                }
            }
            values
        };
        options.extend(values.into_iter().map(|value| ArticleOption {
            option_group_id: group.id,
            option_group_name: group.name.clone(),
            option_value_id: value.id,
            value: value.value.clone(),
        }));
    }
    Ok(options)
}

fn options_label(options: &[ArticleOption]) -> String {
    if options.is_empty() {
        return "–".into();
    }
    options.iter().map(|o| option_text(&o.option_group_name, &o.value)).collect::<Vec<_>>().join(", ")
}

fn option_ids(options: &[ArticleOption]) -> Vec<i64> {
    options.iter().map(|o| o.option_value_id).collect()
}

/// Identifies a variant within its product, whatever the order of its values.
fn combination(options: &[ArticleOption]) -> Vec<i64> {
    let mut ids = option_ids(options);
    ids.sort_unstable();
    ids
}

fn plan(
    rows: &[SheetRow],
    option_headers: &[String],
    articles: &[Article],
    subgroups: &[ProductSubgroup],
    option_groups: &[OptionGroup],
) -> Plan {
    let by_code: HashMap<String, &Article> = articles.iter().map(|a| (a.code.to_uppercase(), a)).collect();
    let subgroups: HashMap<i64, &ProductSubgroup> = subgroups.iter().map(|s| (s.id, s)).collect();
    // Articles attached to others must stay finishings.
    let used_as_finishing: HashSet<i64> =
        articles.iter().flat_map(|a| a.components.iter().map(|c| c.component_article_id)).collect();

    let mut plan = Plan {
        preview: ImportPreview { created: Vec::new(), updated: Vec::new(), unchanged: 0, errors: Vec::new() },
        actions: Vec::new(),
    };
    let mut row_errors: Vec<ImportRowError> = Vec::new();
    let mut checked: Vec<Checked> = Vec::new();
    let mut seen_codes = HashSet::new();

    for row in rows {
        let mut errors: Vec<String> = Vec::new();
        let code = row.text(CODE).to_uppercase();
        let existing = if code.is_empty() {
            None
        } else {
            if !seen_codes.insert(code.clone()) {
                errors.push(format!("Art-Nr. {code} kommt mehrfach vor"));
            }
            let found = by_code.get(&code).copied();
            if found.is_none() {
                errors.push(format!("Art-Nr. {code} gibt es nicht. Für neue Artikel das Feld leer lassen"));
            }
            found
        };

        let name = row.text(NAME).to_string();
        let mut options: Vec<ArticleOption> = Vec::new();
        for header in option_headers {
            let text = row.text(header);
            if text.is_empty() {
                continue;
            }
            match parse_option(text, option_groups, existing) {
                Ok(option) if options.iter().any(|o| o.option_group_id == option.option_group_id) => {
                    errors.push(format!("Variantengruppe «{}» kommt mehrfach vor", option.option_group_name));
                }
                Ok(option) => options.push(option),
                Err(message) => errors.push(message),
            }
        }
        let variant_of = match row.text(VARIANT_OF).to_uppercase().as_str() {
            "" => None,
            reference => {
                let found = by_code.get(reference).copied();
                if found.is_none() {
                    errors.push(format!("{VARIANT_OF}: Art-Nr. {reference} gibt es nicht"));
                }
                found
            }
        };
        if name.is_empty() && variant_of.is_none() {
            errors.push("Name fehlt".into());
        }

        let subgroup = match row.text(SUBGROUP_ID) {
            "" => {
                errors.push("Warenuntergruppe-ID fehlt".into());
                None
            }
            text => {
                let found = text.parse().ok().and_then(|id: i64| subgroups.get(&id).copied());
                if found.is_none() {
                    errors.push(format!("Warenuntergruppe-ID {text} gibt es nicht"));
                }
                found
            }
        };
        // An article can stay in a deactivated subgroup, but none is moved there.
        if let Some(subgroup) = subgroup {
            if !subgroup.active && existing.is_none_or(|a| a.product_subgroup_id != subgroup.id) {
                errors.push(format!("Warenuntergruppe «{}» ist deaktiviert", subgroup.name));
            }
        }
        let price_cents = workbook::parse_chf(row.text(PRICE));
        if price_cents.is_none() {
            errors.push(format!("Ungültiger Preis «{}», z.B. 12.50", row.text(PRICE)));
        }
        let stock = workbook::parse_count(row.text(STOCK));
        if stock.is_none() {
            errors.push(format!("Ungültiger Bestand «{}», erwartet wird eine ganze Zahl ab 0", row.text(STOCK)));
        }
        let discount_percent = workbook::parse_percent(row.text(DISCOUNT));
        if discount_percent.is_none() {
            errors.push(format!("Ungültiger Rabatt «{}», erwartet wird 0 bis 100", row.text(DISCOUNT)));
        }
        let mut flag = |header: &str, default: bool| {
            let value = workbook::parse_flag(row.text(header), default);
            if value.is_none() {
                errors.push(format!("{header}: «{}» ist weder Ja noch Nein", row.text(header)));
            }
            value.unwrap_or(default)
        };
        let active = flag(ACTIVE, true);
        let discontinued = flag(DISCONTINUED, false);
        let is_finishing = flag(FINISHING, false);
        let orderable = flag(ORDERABLE, false);
        let on_order = parse_on_order(row.text(ON_ORDER), option_groups).unwrap_or_else(|message| {
            errors.push(message);
            Vec::new()
        });
        if let Some(article) = existing {
            if !is_finishing && used_as_finishing.contains(&article.id) {
                errors.push("Veredelung kann nicht entfernt werden: Der Artikel ist an anderen Artikeln angehängt".into());
            }
        }

        let (Some(subgroup), Some(price_cents), Some(stock), Some(discount_percent), true) =
            (subgroup, price_cents, stock, discount_percent, errors.is_empty())
        else {
            row_errors.extend(errors.into_iter().map(|message| ImportRowError { row: row.number, message }));
            continue;
        };
        checked.push(Checked {
            number: row.number,
            existing,
            name,
            variant_of,
            options,
            subgroup,
            internal_number: row.optional(INTERNAL_NUMBER),
            description: row.optional(DESCRIPTION),
            price_cents,
            stock,
            discount_percent,
            active,
            discontinued,
            is_finishing,
            orderable,
            on_order,
        });
    }

    let variants = plan_variants(&checked, articles, &mut row_errors);
    if !row_errors.is_empty() {
        row_errors.sort_by_key(|e| e.row);
        plan.preview.errors = row_errors;
        return plan;
    }

    for (row, variant) in checked.into_iter().zip(variants) {
        let name = variant.as_ref().map_or(row.name.clone(), |v| v.full_name.clone());
        // A base article never has stock.
        let stock = match &variant {
            Some(v) if v.assignment.option_value_ids.is_empty() => 0,
            _ => row.stock,
        };
        let Some(article) = row.existing else {
            plan.preview.created.push(ImportChange { row: row.number, label: name.clone(), changes: Vec::new() });
            plan.actions.push(Action::Create(
                NewArticle {
                    name,
                    product_group_id: row.subgroup.product_group_id,
                    product_subgroup_id: row.subgroup.id,
                    internal_number: row.internal_number,
                    description: row.description,
                    is_finishing: row.is_finishing,
                    price_cents: row.price_cents,
                    stock,
                    discontinued: row.discontinued,
                    discount_percent: row.discount_percent,
                    component_links: Vec::new(),
                },
                variant.map(|v| v.assignment),
            ));
            continue;
        };

        let variant_changed = match (&variant, article.variant_group_id) {
            (None, current) => current.is_some(),
            (Some(v), current) => {
                current.map(VariantTarget::Group) != Some(v.assignment.target.clone())
                    || article.variant_base_name.as_deref() != Some(v.assignment.base_name.as_str())
                    || option_ids(&article.options) != v.assignment.option_value_ids
                    || v.assignment.base_offer.as_ref().is_some_and(|offer| *offer != current_offer(article))
            }
        };
        let update = UpdateArticle {
            id: article.id,
            name,
            product_group_id: row.subgroup.product_group_id,
            product_subgroup_id: row.subgroup.id,
            internal_number: row.internal_number,
            description: row.description,
            is_finishing: row.is_finishing,
            price_cents: row.price_cents,
            stock,
            active: row.active,
            discontinued: row.discontinued,
            discount_percent: row.discount_percent,
            component_links: Vec::new(),
            // Written by the action's variant, not by these.
            option_value_ids: option_ids(&row.options),
            leave_variant_group: false,
            // The base article's offer is written by the action's variant.
            base_orderable: false,
            base_offered_value_ids: Vec::new(),
            variant_states: Vec::new(),
            product_option_groups: Vec::new(),
        };
        let mut changes = changes_of(article, &update);
        if variant_changed {
            let old_product = article.variant_origin_code.as_deref().unwrap_or("–");
            let new_product = variant.as_ref().map_or("–", |v| v.product_label.as_str());
            if old_product != new_product {
                changes.push(format!("Variante von: {old_product} → {new_product}"));
            }
            let (old, new) = (options_label(&article.options), options_label(&row.options));
            if old != new {
                changes.push(format!("Optionen: {old} → {new}"));
            }
            if let Some(offer) = variant.as_ref().and_then(|v| v.assignment.base_offer.as_ref()) {
                if offer.orderable != article.base_orderable {
                    changes.push(format!(
                        "Bestellbar: {} → {}",
                        flag_text(article.base_orderable),
                        flag_text(offer.orderable)
                    ));
                }
                let (old, new) = (on_order_text(&article.base_offered_options), on_order_text(&row.on_order));
                if offer.option_value_ids != current_offer(article).option_value_ids {
                    changes.push(format!(
                        "Auf Bestellung: {} → {}",
                        if old.is_empty() { "–" } else { &old },
                        if new.is_empty() { "–" } else { &new }
                    ));
                }
            }
        }
        if changes.is_empty() {
            plan.preview.unchanged += 1;
        } else {
            plan.preview.updated.push(ImportChange {
                row: row.number,
                label: format!("{} {}", article.code, article.name),
                changes,
            });
            plan.actions.push(Action::Update(Box::new(update), variant_changed.then(|| variant.map(|v| v.assignment))));
        }
    }
    plan
}

/// Works out the product of each row with options or a «Variante von» and
/// checks what needs all rows: the articles of a product share their name
/// without options and their option groups (in the same order), and each
/// combination exists once, counting the product's articles that aren't in
/// the file. A row of a product without options is its base article.
fn plan_variants(rows: &[Checked], articles: &[Article], errors: &mut Vec<ImportRowError>) -> Vec<Option<VariantPlan>> {
    let mut error = |row: u32, message: String| errors.push(ImportRowError { row, message });
    // An article other rows refer to belongs to the same product as they do.
    let referenced: HashSet<i64> = rows.iter().filter_map(|r| r.variant_of.map(|a| a.id)).collect();
    let in_file: HashSet<i64> = rows.iter().filter_map(|r| r.existing.map(|a| a.id)).collect();

    let mut products: Vec<(Product, Vec<usize>)> = Vec::new();
    let mut new_without_options: Vec<usize> = Vec::new();
    for (index, row) in rows.iter().enumerate() {
        let reference = row.variant_of.or(row.existing.filter(|a| referenced.contains(&a.id)));
        if row.options.is_empty() && reference.is_none() {
            if row.existing.is_none() {
                new_without_options.push(index);
            }
            continue;
        }
        let product = match reference {
            Some(article) => article.variant_group_id.map_or(Product::Article(article.id), Product::Group),
            None => Product::Name(row.name.to_lowercase()),
        };
        match products.iter_mut().find(|(p, _)| *p == product) {
            Some((_, members)) => members.push(index),
            None => products.push((product, vec![index])),
        }
    }
    // A new row without options, named like a new product, is its base article.
    for index in new_without_options {
        let product = Product::Name(rows[index].name.to_lowercase());
        if let Some((_, members)) = products.iter_mut().find(|(p, _)| *p == product) {
            members.push(index);
        }
    }

    let mut plans: Vec<Option<VariantPlan>> = rows.iter().map(|_| None).collect();
    // Rows of a product without options: its base article.
    let base_rows: HashSet<usize> =
        products.iter().flat_map(|(_, members)| members.iter().copied()).filter(|&m| rows[m].options.is_empty()).collect();
    for (product_index, (product, members)) in products.iter().enumerate() {
        if let Product::Article(id) = product {
            let code = articles.iter().find(|a| a.id == *id).map_or("", |a| a.code.as_str());
            if !members.iter().any(|&m| rows[m].existing.is_some_and(|a| a.id == *id)) {
                for &m in members {
                    error(
                        rows[m].number,
                        format!("Art-Nr. {code} ist noch keine Variante: ihre Zeile gehört auch in die Datei (ohne Optionen wird sie der Basisartikel)"),
                    );
                }
                continue;
            }
            if members.iter().all(|&m| rows[m].options.is_empty()) {
                for &m in members {
                    error(rows[m].number, format!("Varianten von Art-Nr. {code} brauchen Optionen"));
                }
                continue;
            }
        }

        // The name without options: the same in every row that gives one.
        let named: Vec<&Checked> = members.iter().map(|&m| &rows[m]).filter(|r| !r.name.is_empty()).collect();
        let base_name = match (named.first(), product) {
            (Some(row), _) => row.name.clone(),
            (None, Product::Group(group_id)) => articles
                .iter()
                .find(|a| a.variant_group_id == Some(*group_id))
                .and_then(|a| a.variant_base_name.clone())
                .unwrap_or_default(),
            (None, _) => {
                for &m in members {
                    error(rows[m].number, "Name (ohne Optionen) fehlt".into());
                }
                continue;
            }
        };
        for row in &named {
            if row.name.to_lowercase() != base_name.to_lowercase() {
                error(
                    row.number,
                    format!("Name «{}» weicht von «{base_name}» ab: alle Varianten eines Produkts haben denselben Namen ohne Optionen", row.name),
                );
            }
        }
        let (target, product_label) = match product {
            Product::Group(group_id) => (
                VariantTarget::Group(*group_id),
                articles
                    .iter()
                    .find(|a| a.variant_group_id == Some(*group_id))
                    .and_then(|a| a.variant_origin_code.clone())
                    .unwrap_or_default(),
            ),
            Product::Article(id) => (
                VariantTarget::New(product_index),
                articles.iter().find(|a| a.id == *id).map_or(String::new(), |a| a.code.clone()),
            ),
            Product::Name(_) => (VariantTarget::New(product_index), format!("neues Produkt «{base_name}»")),
        };

        // Variants of the product staying as they are, outside the file.
        let mut taken: HashMap<Vec<i64>, String> = match product {
            Product::Group(group_id) => articles
                .iter()
                .filter(|a| a.variant_group_id == Some(*group_id) && !in_file.contains(&a.id))
                .map(|a| (combination(&a.options), format!("Art-Nr. {}", a.code)))
                .collect(),
            _ => HashMap::new(),
        };
        // The base article has no options and fits any order.
        let first = members.iter().map(|&m| &rows[m]).find(|r| !r.options.is_empty());
        let structure: Vec<i64> = first.map_or(Vec::new(), |r| r.options.iter().map(|o| o.option_group_id).collect());
        // The product's option groups, for the base article's offer: from
        // the file, or else from its variants outside it.
        let product_groups: Vec<(i64, String)> = first
            .map(|r| &r.options)
            .or_else(|| match product {
                Product::Group(group_id) => articles
                    .iter()
                    .find(|a| a.variant_group_id == Some(*group_id) && !a.options.is_empty())
                    .map(|a| &a.options),
                _ => None,
            })
            .map_or(Vec::new(), |options| {
                options.iter().map(|o| (o.option_group_id, o.option_group_name.clone())).collect()
            });
        for &m in members {
            let row = &rows[m];
            let full_name = variant_name(&base_name, &row.options);
            if let Some(first) = first.filter(|_| !row.options.is_empty()) {
                if row.options.iter().map(|o| o.option_group_id).ne(structure.iter().copied()) {
                    error(
                        row.number,
                        format!(
                            "Alle Varianten von «{base_name}» brauchen dieselben Variantengruppen in derselben Reihenfolge wie Zeile {}",
                            first.number
                        ),
                    );
                    continue;
                }
            }
            if let Some(other) = taken.insert(combination(&row.options), format!("Zeile {}", row.number)) {
                let message = match row.options.is_empty() {
                    true => format!("«{base_name}» hat schon einen Basisartikel ohne Optionen ({other})"),
                    false => format!("«{full_name}» gibt es schon ({other})"),
                };
                error(row.number, message);
                continue;
            }
            let base_offer = if row.options.is_empty() {
                if let Some(extra) =
                    row.on_order.iter().find(|o| !product_groups.iter().any(|(id, _)| *id == o.option_group_id))
                {
                    error(row.number, format!("{ON_ORDER}: «{}» ist keine Variantengruppe von «{base_name}»", extra.option_group_name));
                    continue;
                }
                if row.orderable {
                    if product_groups.is_empty() {
                        error(row.number, format!("«{base_name}» hat noch keine Varianten und kann nicht bestellbar sein"));
                        continue;
                    }
                    if let Some((_, name)) =
                        product_groups.iter().find(|(id, _)| !row.on_order.iter().any(|o| o.option_group_id == *id))
                    {
                        error(row.number, format!("Bestellbar: bei «{name}» mindestens einen Wert in «{ON_ORDER}» angeben"));
                        continue;
                    }
                }
                let mut option_value_ids = option_ids(&row.on_order);
                option_value_ids.sort_unstable();
                Some(BaseOffer { orderable: row.orderable, option_value_ids })
            } else {
                None
            };
            plans[m] = Some(VariantPlan {
                assignment: VariantAssignment {
                    target: target.clone(),
                    base_name: base_name.clone(),
                    option_value_ids: option_ids(&row.options),
                    base_offer,
                },
                full_name,
                product_label: product_label.clone(),
            });
        }
    }
    // Only a base article is ordered in options.
    for (index, row) in rows.iter().enumerate() {
        if !base_rows.contains(&index) && (row.orderable || !row.on_order.is_empty()) {
            error(
                row.number,
                format!("{ORDERABLE} und {ON_ORDER} gelten nur in der Zeile des Basisartikels; hier leer lassen"),
            );
        }
    }
    // The base article defines its product and stays in it, without options.
    for (index, row) in rows.iter().enumerate() {
        let Some((article, group_id)) =
            row.existing.filter(|a| a.options.is_empty()).and_then(|a| a.variant_group_id.map(|g| (a, g)))
        else {
            continue;
        };
        let stays = plans[index].as_ref().is_some_and(|plan| {
            plan.assignment.target == VariantTarget::Group(group_id) && plan.assignment.option_value_ids.is_empty()
        });
        if !stays {
            error(
                row.number,
                format!(
                    "Art-Nr. {} ist der Basisartikel von «{}»: er bleibt ohne Optionen in seinem Produkt",
                    article.code,
                    article.variant_base_name.as_deref().unwrap_or(&article.name)
                ),
            );
        }
    }
    plans
}

/// The base article's offer as stored, comparable with the file's.
fn current_offer(article: &Article) -> BaseOffer {
    let mut option_value_ids: Vec<i64> = article.base_offered_options.iter().map(|o| o.option_value_id).collect();
    option_value_ids.sort_unstable();
    BaseOffer { orderable: article.base_orderable, option_value_ids }
}

fn changes_of(article: &Article, update: &UpdateArticle) -> Vec<String> {
    let optional = |value: &Option<String>| value.as_deref().unwrap_or("–").to_string();
    let mut changes = Vec::new();
    let mut compare = |label: &str, old: String, new: String| {
        if old != new {
            changes.push(format!("{label}: {old} → {new}"));
        }
    };
    compare(NAME, article.name.clone(), update.name.clone());
    compare(SUBGROUP_ID, article.product_subgroup_id.to_string(), update.product_subgroup_id.to_string());
    compare(INTERNAL_NUMBER, optional(&article.internal_number), optional(&update.internal_number));
    compare(DESCRIPTION, optional(&article.description), optional(&update.description));
    compare("Preis", format_amount(article.price_cents), format_amount(update.price_cents));
    compare(STOCK, article.stock.to_string(), update.stock.to_string());
    compare("Aktions-Rabatt", format!("{} %", article.discount_percent), format!("{} %", update.discount_percent));
    compare(ACTIVE, flag_text(article.active).into(), flag_text(update.active).into());
    compare(DISCONTINUED, flag_text(article.discontinued).into(), flag_text(update.discontinued).into());
    compare(FINISHING, flag_text(article.is_finishing).into(), flag_text(update.is_finishing).into());
    changes
}

async fn load_plan(pool: &SqlitePool, path: &Path) -> Result<(Plan, Vec<Article>), AppError> {
    // Option columns can be added at the end; the check below still wants
    // them numbered on from «Option 1».
    let headers = workbook::read_headers(path, SHEET)?;
    let option_columns = headers.len().saturating_sub(FIXED.len()).max(MIN_OPTION_COLUMNS);
    let template = template(option_columns);
    let template: Vec<&str> = template.iter().map(String::as_str).collect();
    let rows = workbook::read_sheet(path, SHEET, &template, &[FULL_NAME, SUBGROUP_NAME])?;
    let option_headers: Vec<String> = (1..=option_columns).map(option_header).collect();

    let articles = ArticleRepository::list(pool).await?;
    let subgroups = ProductSubgroupRepository::list(pool).await?;
    let option_groups = OptionGroupRepository::list(pool).await?;
    Ok((plan(&rows, &option_headers, &articles, &subgroups, &option_groups), articles))
}

pub async fn preview(pool: &SqlitePool, path: &Path) -> Result<ImportPreview, AppError> {
    Ok(load_plan(pool, path).await?.0.preview)
}

/// Takes over the file in one transaction: all of it, or nothing.
pub async fn apply(pool: &SqlitePool, path: &Path) -> Result<ImportResult, AppError> {
    let (plan, articles) = load_plan(pool, path).await?;
    if !plan.preview.errors.is_empty() {
        return Err(AppError::Validation("Die Datei enthält Fehler, es wurde nichts übernommen".into()));
    }

    let mut codes: HashSet<String> = articles.into_iter().map(|a| a.code).collect();
    let mut assignments: Vec<(i64, Option<VariantAssignment>)> = Vec::new();
    let mut tx = pool.begin().await?;
    for action in &plan.actions {
        match action {
            Action::Create(article, variant) => {
                let code = loop {
                    let candidate = random_code();
                    if codes.insert(candidate.clone()) {
                        break candidate;
                    }
                };
                let id = ArticleRepository::create_in(&mut tx, &code, article).await?;
                if variant.is_some() {
                    assignments.push((id, variant.clone()));
                }
            }
            Action::Update(article, variant) => {
                ArticleRepository::update_fields_in(&mut tx, article).await?;
                if let Some(variant) = variant {
                    assignments.push((article.id, variant.clone()));
                }
            }
        }
    }
    ArticleRepository::assign_variants_in(&mut tx, &assignments).await?;
    tx.commit().await?;
    Ok(ImportResult { created: plan.preview.created.len(), updated: plan.preview.updated.len() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::excel::workbook::tests::write_test_file;

    const SEED: &str = "
        INSERT INTO product_group (id, name) VALUES (1, 'Shirts');
        INSERT INTO product_subgroup (id, name, product_group_id, active)
            VALUES (5, 'Kinder', 1, 1), (6, 'Erwachsene', 1, 1), (7, 'Alt', 1, 0);
        INSERT INTO article (id, code, name, product_group_id, product_subgroup_id, price_cents, stock, is_finishing)
            VALUES (1, 'K7Q2XM', 'Shirt rot', 1, 5, 2500, 3, 0),
                   (2, '00123', 'Druck', 1, 5, 500, 9, 1);
        INSERT INTO article_component (article_id, component_article_id, price_override_cents) VALUES (1, 2, 400);
    ";

    fn with_pool(test: impl AsyncFnOnce(&SqlitePool, &Path)) {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let dir = std::env::temp_dir().join(format!("tiny-sales-test-{}", uuid::Uuid::new_v4()));
            let pool = crate::db::connect_and_migrate(&dir.join("tiny-sales.db")).await.unwrap();
            sqlx::raw_sql(SEED).execute(&pool).await.unwrap();
            test(&pool, &dir).await;
            pool.close().await;
            let _ = std::fs::remove_dir_all(&dir);
        });
    }

    /// Rows given as Art-Nr., Name, Warenuntergruppe-ID, Interne Nr.,
    /// Beschreibung, Preis, Bestand, Rabatt, Aktiv, Auslaufend, Veredelung,
    /// then optionally Variante von and the options; the automatic columns
    /// are left empty.
    fn write(path: &Path, rows: &[Vec<&str>]) {
        let option_columns = rows.iter().map(|r| r.len().saturating_sub(14)).max().unwrap_or(0).max(MIN_OPTION_COLUMNS);
        let headers = template(option_columns);
        let headers: Vec<&str> = headers.iter().map(String::as_str).collect();
        let rows: Vec<Vec<&str>> = rows
            .iter()
            .map(|r| {
                let at = |i: usize| r.get(i).copied().unwrap_or("");
                let mut row = vec![
                    at(0), at(1), "", at(11), at(2), "", at(3), at(4), at(5), at(6), at(7), at(8), at(9), at(10), at(12),
                    at(13),
                ];
                row.extend(r.iter().skip(14));
                row.resize(headers.len(), "");
                row
            })
            .collect();
        write_test_file(path, SHEET, &headers, &rows);
    }

    /// Art-Nr., Name, Variante von and options; the rest as for a shirt.
    fn variant_row<'a>(code: &'a str, name: &'a str, variant_of: &'a str, options: &[&'a str]) -> Vec<&'a str> {
        let mut row = vec![code, name, "5", "", "", "25", "1", "", "", "", "", variant_of, "", ""];
        row.extend(options);
        row
    }

    /// A base article's row with how it can be ordered.
    fn base_row<'a>(code: &'a str, name: &'a str, variant_of: &'a str, orderable: &'a str, on_order: &'a str) -> Vec<&'a str> {
        vec![code, name, "5", "", "", "25", "", "", "", "", "", variant_of, orderable, on_order]
    }

    /// Option groups, and article 1 and 3 as variants of "Shirt".
    const VARIANTS: &str = "
        INSERT INTO option_group (id, name, active) VALUES (1, 'Farbe', 1), (2, 'Grösse', 1), (3, 'Alt', 0), (4, 'Ärmel', 1);
        INSERT INTO option_value (id, option_group_id, value, position)
            VALUES (1, 1, 'Rot', 0), (2, 1, 'Blau', 1), (3, 1, 'Grün', 2), (4, 2, 'M', 0), (5, 2, 'L', 1), (6, 3, 'X', 0),
                   (7, 4, 'Kurz', 0);
        INSERT INTO article_variant_group (id, base_name) VALUES (1, 'Shirt');
        UPDATE article SET variant_group_id = 1, name = 'Shirt - Rot / M' WHERE id = 1;
        INSERT INTO article (id, code, name, product_group_id, product_subgroup_id, price_cents, stock, variant_group_id)
            VALUES (3, 'B1B2B3', 'Shirt - Blau / M', 1, 5, 2500, 1, 1),
                   (4, 'P1P2P3', 'Polo rot', 1, 5, 3000, 0, NULL);
        INSERT INTO article_option_value (article_id, position, option_value_id)
            VALUES (1, 0, 1), (1, 1, 4), (3, 0, 2), (3, 1, 4);
    ";

    async fn add_variants(pool: &SqlitePool) {
        sqlx::raw_sql(VARIANTS).execute(pool).await.unwrap();
    }

    fn by_name<'a>(articles: &'a [Article], name: &str) -> &'a Article {
        articles.iter().find(|a| a.name == name).unwrap_or_else(|| panic!("{name} not in {:?}", articles.iter().map(|a| &a.name).collect::<Vec<_>>()))
    }

    #[test]
    fn exported_file_can_be_imported_without_changes() {
        with_pool(async |pool, dir| {
            let path = dir.join("artikel.xlsx");
            export(pool, &path).await.unwrap();
            let preview = preview(pool, &path).await.unwrap();
            assert!(preview.errors.is_empty(), "{:?}", preview.errors);
            assert_eq!((preview.created.len(), preview.updated.len(), preview.unchanged), (0, 0, 2));
        });
    }

    #[test]
    fn imports_new_and_changed_articles_and_keeps_finishings() {
        with_pool(async |pool, dir| {
            let path = dir.join("artikel.xlsx");
            write(
                &path,
                &[
                    vec!["K7Q2XM", "Shirt rot", "6", "M-1", "", "27,50", "4", "10", "Ja", "Nein", "Nein"],
                    vec!["", "Shirt blau", "6", "", "Neu", "30", "", "", "", "", ""],
                ],
            );
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors.is_empty(), "{:?}", check.errors);
            assert_eq!((check.created.len(), check.updated.len()), (1, 1));
            assert!(check.updated[0].changes.contains(&"Preis: 25.00 → 27.50".to_string()), "{:?}", check.updated[0]);

            let result = apply(pool, &path).await.unwrap();
            assert_eq!((result.created, result.updated), (1, 1));

            let articles = ArticleRepository::list(pool).await.unwrap();
            let red = articles.iter().find(|a| a.code == "K7Q2XM").unwrap();
            assert_eq!((red.price_cents, red.stock, red.product_subgroup_id), (2750, 4, 6));
            assert_eq!(red.discount_percent, 10.0);
            assert_eq!(red.components.len(), 1, "the finishing was lost");
            let blue = by_name(&articles, "Shirt blau");
            assert_eq!((blue.product_group_id, blue.stock, blue.active), (1, 0, true));
            assert_eq!(blue.code.len(), 6);
            // A row missing from the file leaves its article alone.
            assert_eq!(articles.iter().find(|a| a.code == "00123").unwrap().stock, 9);
        });
    }

    #[test]
    fn any_error_keeps_the_whole_file_out() {
        with_pool(async |pool, dir| {
            let path = dir.join("artikel.xlsx");
            write(
                &path,
                &[
                    vec!["", "Gültig", "6", "", "", "10", "", "", "", "", ""],
                    vec!["GIBTESNICHT", "A", "6", "", "", "10", "", "", "", "", ""],
                    vec!["", "", "99", "", "", "abc", "-1", "200", "vielleicht", "", ""],
                    vec!["", "In deaktivierter", "7", "", "", "10", "", "", "", "", ""],
                    vec!["00123", "Druck", "5", "", "", "5", "9", "", "", "", "Nein"],
                ],
            );
            let check = preview(pool, &path).await.unwrap();
            let rows: Vec<u32> = check.errors.iter().map(|e| e.row).collect();
            assert_eq!(rows.iter().filter(|r| **r == 4).count(), 6, "{:?}", check.errors);
            assert!(rows.contains(&3) && rows.contains(&5) && rows.contains(&6), "{:?}", check.errors);
            assert!(!rows.contains(&2));

            assert!(apply(pool, &path).await.is_err());
            assert_eq!(ArticleRepository::list(pool).await.unwrap().len(), 2);
        });
    }

    #[test]
    fn same_number_twice_is_an_error() {
        with_pool(async |pool, dir| {
            let path = dir.join("artikel.xlsx");
            let row = vec!["K7Q2XM", "Shirt rot", "5", "", "", "25", "3", "", "", "", ""];
            write(&path, &[row.clone(), row]);
            let check = preview(pool, &path).await.unwrap();
            assert_eq!(check.errors.len(), 1);
            assert_eq!(check.errors[0].row, 3);
        });
    }

    #[test]
    fn exported_variants_can_be_imported_without_changes() {
        with_pool(async |pool, dir| {
            add_variants(pool).await;
            let path = dir.join("artikel.xlsx");
            export(pool, &path).await.unwrap();
            let preview = preview(pool, &path).await.unwrap();
            assert!(preview.errors.is_empty(), "{:?}", preview.errors);
            assert_eq!((preview.created.len(), preview.updated.len(), preview.unchanged), (0, 0, 4));
        });
    }

    #[test]
    fn a_copied_row_with_other_options_becomes_a_further_variant() {
        with_pool(async |pool, dir| {
            add_variants(pool).await;
            let path = dir.join("artikel.xlsx");
            // As exported: the name without options and the Stammartikel.
            write(&path, &[variant_row("", "Shirt", "K7Q2XM", &["Farbe: grün", "Grösse: L"])]);
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors.is_empty(), "{:?}", check.errors);
            assert_eq!(check.created[0].label, "Shirt - Grün / L");
            apply(pool, &path).await.unwrap();

            let articles = ArticleRepository::list(pool).await.unwrap();
            let green = by_name(&articles, "Shirt - Grün / L");
            assert_eq!(green.variant_group_id, Some(1));
            assert_eq!(green.variant_origin_code.as_deref(), Some("K7Q2XM"));
        });
    }

    #[test]
    fn a_new_name_without_options_renames_the_whole_product() {
        with_pool(async |pool, dir| {
            add_variants(pool).await;
            let path = dir.join("artikel.xlsx");
            write(
                &path,
                &[
                    variant_row("B1B2B3", "Hemd", "K7Q2XM", &["Farbe: Blau", "Grösse: M"]),
                    // Any article of the product will do, and the name may be empty.
                    variant_row("", "", "B1B2B3", &["Farbe: Rot", "Grösse: L"]),
                ],
            );
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors.is_empty(), "{:?}", check.errors);
            apply(pool, &path).await.unwrap();

            let articles = ArticleRepository::list(pool).await.unwrap();
            for name in ["Hemd - Rot / M", "Hemd - Blau / M", "Hemd - Rot / L"] {
                assert_eq!(by_name(&articles, name).variant_group_id, Some(1));
            }
        });
    }

    #[test]
    fn articles_on_their_own_and_new_rows_become_products() {
        with_pool(async |pool, dir| {
            add_variants(pool).await;
            let path = dir.join("artikel.xlsx");
            write(
                &path,
                &[
                    // The polo so far on its own, referred to by a new row.
                    variant_row("P1P2P3", "Polo", "", &["Farbe: Rot"]),
                    variant_row("", "", "P1P2P3", &["Farbe: Blau"]),
                    // A new product of new rows only, by their name.
                    variant_row("", "Arden", "", &["Grösse: M", "Farbe: Rot"]),
                    variant_row("", "Arden", "", &["Grösse: L", "Farbe: Rot"]),
                ],
            );
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors.is_empty(), "{:?}", check.errors);
            assert!(check.updated[0].changes.contains(&"Variante von: – → P1P2P3".to_string()), "{:?}", check.updated);
            apply(pool, &path).await.unwrap();

            let articles = ArticleRepository::list(pool).await.unwrap();
            let polo = by_name(&articles, "Polo - Rot");
            assert_eq!(polo.code, "P1P2P3");
            assert_eq!(by_name(&articles, "Polo - Blau").variant_group_id, polo.variant_group_id);
            assert_eq!(polo.variant_origin_code.as_deref(), Some("P1P2P3"));
            let arden = by_name(&articles, "Arden - M / Rot");
            assert!(arden.variant_group_id.is_some() && arden.variant_group_id != polo.variant_group_id);
            assert_eq!(by_name(&articles, "Arden - L / Rot").variant_group_id, arden.variant_group_id);
        });
    }

    #[test]
    fn option_columns_can_be_added_at_the_end() {
        with_pool(async |pool, dir| {
            add_variants(pool).await;
            let path = dir.join("artikel.xlsx");
            write(&path, &[variant_row("", "Arden", "", &["Farbe: Rot", "Grösse: M", "", "Ärmel: kurz"])]);
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors.is_empty(), "{:?}", check.errors);
            apply(pool, &path).await.unwrap();
            let articles = ArticleRepository::list(pool).await.unwrap();
            assert_eq!(by_name(&articles, "Arden - Rot / M / Kurz").options.len(), 3);

            // The export makes room for it, and keeps at least three.
            export(pool, &path).await.unwrap();
            let headers = workbook::read_headers(&path, SHEET).unwrap();
            assert_eq!(headers.len(), FIXED.len() + 3);

            let mut headers = template(4);
            headers[FIXED.len() + 3] = "Ärmel".into();
            let headers: Vec<&str> = headers.iter().map(String::as_str).collect();
            write_test_file(&path, SHEET, &headers, &[]);
            let err = preview(pool, &path).await.unwrap_err().to_string();
            assert!(err.contains("erwartet wird «Option 4»"), "{err}");
        });
    }

    #[test]
    fn the_order_of_the_options_in_the_file_applies_to_the_whole_product() {
        with_pool(async |pool, dir| {
            add_variants(pool).await;
            let path = dir.join("artikel.xlsx");
            // Only the Stammartikel is in the file; its sibling follows.
            write(&path, &[variant_row("K7Q2XM", "Shirt", "K7Q2XM", &["Grösse: M", "Farbe: Rot"])]);
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors.is_empty(), "{:?}", check.errors);
            apply(pool, &path).await.unwrap();
            let articles = ArticleRepository::list(pool).await.unwrap();
            assert_eq!(by_name(&articles, "Shirt - M / Rot").code, "K7Q2XM");
            assert_eq!(by_name(&articles, "Shirt - M / Blau").code, "B1B2B3");

            // A combination is the same in any order.
            write(&path, &[variant_row("", "Shirt", "K7Q2XM", &["Farbe: Blau", "Grösse: M"])]);
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors[0].message.contains("Art-Nr. B1B2B3"), "{:?}", check.errors);
        });
    }

    #[test]
    fn clearing_the_variant_columns_takes_an_article_out() {
        with_pool(async |pool, dir| {
            add_variants(pool).await;
            let path = dir.join("artikel.xlsx");
            write(
                &path,
                &[
                    vec!["K7Q2XM", "Shirt rot", "5", "", "", "25", "3", "", "", "", ""],
                    vec!["B1B2B3", "Shirt blau", "5", "", "", "25", "1", "", "", "", ""],
                ],
            );
            apply(pool, &path).await.unwrap();
            let red = ArticleRepository::find_by_id(pool, 1).await.unwrap().unwrap();
            assert_eq!((red.name.as_str(), red.variant_group_id, red.options.len()), ("Shirt rot", None, 0));
            let groups: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM article_variant_group").fetch_one(pool).await.unwrap();
            assert_eq!(groups, 0, "the empty group was left behind");
        });
    }

    #[test]
    fn a_row_without_options_is_the_base_article() {
        with_pool(async |pool, dir| {
            add_variants(pool).await;
            let path = dir.join("artikel.xlsx");
            write(
                &path,
                &[
                    // A base article for the shirt, ...
                    variant_row("", "Shirt", "K7Q2XM", &[]),
                    // ... and a new product with one, by their name.
                    variant_row("", "Arden", "", &["Farbe: Rot"]),
                    variant_row("", "Arden", "", &[]),
                    variant_row("", "Arden", "", &["Farbe: Blau"]),
                    // The polo is referred to and stays without options.
                    variant_row("P1P2P3", "Polo", "", &[]),
                    variant_row("", "Polo", "P1P2P3", &["Farbe: Rot"]),
                ],
            );
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors.is_empty(), "{:?}", check.errors);
            apply(pool, &path).await.unwrap();

            let articles = ArticleRepository::list(pool).await.unwrap();
            let shirt = by_name(&articles, "Shirt");
            assert_eq!((shirt.variant_group_id, shirt.options.len()), (Some(1), 0));
            assert_eq!(by_name(&articles, "Shirt - Rot / M").variant_origin_code.as_deref(), Some(shirt.code.as_str()));
            let arden = by_name(&articles, "Arden");
            assert!(arden.variant_group_id.is_some());
            assert_eq!(by_name(&articles, "Arden - Blau").variant_origin_code.as_deref(), Some(arden.code.as_str()));
            let polo = by_name(&articles, "Polo");
            assert_eq!(by_name(&articles, "Polo - Rot").variant_group_id, polo.variant_group_id);
            assert_eq!(polo.variant_origin_code.as_deref(), Some("P1P2P3"));

            // The export refers to the base articles and reads back unchanged.
            export(pool, &path).await.unwrap();
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors.is_empty(), "{:?}", check.errors);
            assert_eq!((check.created.len(), check.updated.len()), (0, 0), "{:?}", check.updated);

            // One base article per product.
            write(&path, &[variant_row("", "Shirt", "B1B2B3", &[])]);
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors[0].message.contains("Basisartikel"), "{:?}", check.errors);

            // It stays in its product, without options.
            let code = shirt.code.clone();
            write(&path, &[variant_row(&code, "Shirt", "", &[])]);
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors[0].message.contains("ist der Basisartikel"), "{:?}", check.errors);
            write(&path, &[variant_row(&code, "Shirt", &code, &["Farbe: Grün", "Grösse: L"])]);
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors.iter().any(|e| e.message.contains("ist der Basisartikel")), "{:?}", check.errors);
        });
    }

    #[test]
    fn a_base_article_is_made_orderable_in_one_go() {
        with_pool(async |pool, dir| {
            add_variants(pool).await;
            let path = dir.join("artikel.xlsx");
            write(
                &path,
                &[
                    base_row("", "Arden", "", "Ja", "Farbe: Grün, rot; Grösse: *"),
                    variant_row("", "Arden", "", &["Farbe: Rot", "Grösse: M"]),
                    variant_row("", "Arden", "", &["Farbe: Blau", "Grösse: M"]),
                ],
            );
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors.is_empty(), "{:?}", check.errors);
            apply(pool, &path).await.unwrap();
            let articles = ArticleRepository::list(pool).await.unwrap();
            let arden = by_name(&articles, "Arden");
            assert!(arden.base_orderable);
            assert_eq!(on_order_text(&arden.base_offered_options), "Farbe: Rot, Grün; Grösse: M, L");

            // The export writes it back, unchanged on import.
            export(pool, &path).await.unwrap();
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors.is_empty(), "{:?}", check.errors);
            assert_eq!(check.updated.len(), 0, "{:?}", check.updated);

            // A changed offer of an existing base article.
            let code = arden.code.clone();
            write(&path, &[base_row(&code, "Arden", &code, "Nein", "Farbe: Grün; Grösse: L")]);
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors.is_empty(), "{:?}", check.errors);
            let changes = &check.updated[0].changes;
            assert!(changes.contains(&"Bestellbar: Ja → Nein".to_string()), "{changes:?}");
            assert!(changes.contains(&"Auf Bestellung: Farbe: Rot, Grün; Grösse: M, L → Farbe: Grün; Grösse: L".to_string()), "{changes:?}");
            apply(pool, &path).await.unwrap();
            let arden = ArticleRepository::find_by_id(pool, arden.id).await.unwrap().unwrap();
            assert_eq!((arden.base_orderable, arden.base_offered_options.len()), (false, 2));
        });
    }

    #[test]
    fn an_offer_needs_a_base_article_and_the_products_groups() {
        with_pool(async |pool, dir| {
            add_variants(pool).await;
            let path = dir.join("artikel.xlsx");
            write(
                &path,
                &[
                    // Orderable, but without a size.
                    base_row("", "Arden", "", "Ja", "Farbe: Grün"),
                    variant_row("", "Arden", "", &["Farbe: Rot", "Grösse: M"]),
                    // Ärmel isn't a group of the shirt.
                    base_row("", "Shirt", "K7Q2XM", "Nein", "Ärmel: Kurz"),
                    // Only the base article is ordered in options.
                    {
                        let mut row = variant_row("", "Polo", "", &["Farbe: Rot"]);
                        row[12] = "Ja";
                        row
                    },
                    base_row("", "Hemd", "", "", "Farbe: Lila"),
                ],
            );
            let check = preview(pool, &path).await.unwrap();
            let messages: Vec<&str> = check.errors.iter().map(|e| e.message.as_str()).collect();
            assert_eq!(check.errors.iter().map(|e| e.row).collect::<Vec<_>>(), vec![2, 4, 5, 6], "{messages:#?}");
            assert!(messages[0].contains("bei «Grösse»"), "{messages:?}");
            assert!(messages[1].contains("keine Variantengruppe"), "{messages:?}");
            assert!(messages[2].contains("nur in der Zeile des Basisartikels"), "{messages:?}");
            assert!(messages[3].contains("Lila"), "{messages:?}");
        });
    }

    #[test]
    fn invalid_variants_keep_the_whole_file_out() {
        with_pool(async |pool, dir| {
            add_variants(pool).await;
            let path = dir.join("artikel.xlsx");
            write(
                &path,
                &[
                    variant_row("", "Shirt", "K7Q2XM", &["Farbe: Blau", "Grösse: M"]),
                    variant_row("", "Shirt", "K7Q2XM", &["Farbe: Grün"]),
                    variant_row("", "Hemd", "K7Q2XM", &["Farbe: Grün", "Grösse: L"]),
                    variant_row("", "Neu", "", &["Farbe Rot"]),
                    variant_row("", "Neu", "", &["Muster: Rot"]),
                    variant_row("", "Neu", "", &["Farbe: Lila"]),
                    variant_row("", "Neu", "", &["Alt: X"]),
                    variant_row("", "Neu", "", &["Farbe: Rot", "Farbe: Blau"]),
                    variant_row("", "Neu", "GIBTESNICHT", &["Farbe: Rot"]),
                    variant_row("", "Ohne", "K7Q2XM", &[]),
                    // The polo isn't a variant, and its row isn't in the file.
                    variant_row("", "Polo", "P1P2P3", &["Farbe: Blau"]),
                    variant_row("", "", "", &["Farbe: Blau"]),
                ],
            );
            let check = preview(pool, &path).await.unwrap();
            let rows: Vec<u32> = check.errors.iter().map(|e| e.row).collect();
            assert_eq!(rows, (2..=13).collect::<Vec<u32>>(), "{:#?}", check.errors);
            assert!(check.errors[0].message.contains("Art-Nr. B1B2B3"), "{:?}", check.errors[0]);
            assert!(check.errors[2].message.contains("weicht von «Shirt» ab"), "{:?}", check.errors[2]);
            assert!(apply(pool, &path).await.is_err());
        });
    }
}
