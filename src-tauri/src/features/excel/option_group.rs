//! Export and import of option groups ("Variantengruppen"). A row is one
//! group with all its values in one cell, separated by commas, which is the
//! quickest way to type them.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use rust_xlsxwriter::{DataValidation, Workbook, XlsxError};
use sqlx::SqlitePool;

use crate::error::AppError;
use crate::features::option_group::model::{OptionGroup, OptionValueInput, UpdateOptionGroup};
use crate::features::option_group::repository::OptionGroupRepository;
use crate::features::option_group::service::{validate_update, validate_values};

use super::model::{ImportChange, ImportPreview, ImportResult, ImportRowError};
use super::workbook::{self, flag_text, SheetRow};

const SHEET: &str = "Variantengruppen";

const ID: &str = "ID";
const NAME: &str = "Name";
const VALUES: &str = "Werte";
const ACTIVE: &str = "Aktiv";

/// The columns of the exported file, which an imported one must keep.
const TEMPLATE: [&str; 4] = [ID, NAME, VALUES, ACTIVE];

/// Rows prepared with the Ja/Nein dropdown, for adding groups.
const ROWS_FOR_NEW_GROUPS: u32 = 200;

const NOTES: [&str; 7] = [
    "Variantengruppen importieren und anpassen",
    "Zeile ohne ID: eine neue Variantengruppe. Zeile mit ID: diese Variantengruppe wird angepasst.",
    "Pflichtfelder (rosa): Name und Werte. Die Werte stehen in einer Zelle, durch Komma getrennt und in der gewünschten Reihenfolge, z.B. S, M, L, XL.",
    "Werte werden nie gelöscht: Fehlt ein bisheriger Wert in der Liste, bleibt er erhalten und wird hinten angehängt. Werte umbenennen oder löschen Sie im Programm.",
    "Gross- und Kleinschreibung: «rot» und «Rot» gelten als derselbe Wert; die Schreibweise in der Datei wird übernommen und ändert die Namen der betroffenen Artikel.",
    "Leeres Feld «Aktiv» zählt als Ja. Eine fehlende Zeile lässt die Variantengruppe unverändert.",
    "Vor dem Übernehmen zeigt das Programm alle Änderungen. Enthält die Datei einen Fehler, wird nichts übernommen.",
];

pub async fn export(pool: &SqlitePool, path: &Path) -> Result<(), AppError> {
    let groups = OptionGroupRepository::list(pool).await?;
    let workbook = build_workbook(&groups).map_err(workbook::build_error)?;
    workbook::save(workbook, path)
}

fn build_workbook(groups: &[OptionGroup]) -> Result<Workbook, XlsxError> {
    let mut workbook = Workbook::new();
    let sheet = workbook.add_worksheet();
    sheet.set_name(SHEET)?;
    workbook::write_headers(sheet, &[(ID, false, 8.0), (NAME, true, 26.0), (VALUES, true, 70.0), (ACTIVE, false, 8.0)])?;
    let text = workbook::text_format();
    sheet.set_column_format(1, &text)?;
    sheet.set_column_format(2, &text)?;

    for (index, group) in groups.iter().enumerate() {
        let row = index as u32 + 1;
        sheet.write_number(row, 0, group.id as f64)?;
        sheet.write_string_with_format(row, 1, &group.name, &text)?;
        sheet.write_string_with_format(row, 2, join_values(group.values.iter().map(|v| v.value.as_str())), &text)?;
        sheet.write_string(row, 3, flag_text(group.active))?;
    }
    let last_row = groups.len() as u32 + ROWS_FOR_NEW_GROUPS;
    let yes_no = DataValidation::new().allow_list_strings(&["Ja", "Nein"])?;
    sheet.add_data_validation(1, 3, last_row, 3, &yes_no)?;

    workbook::write_notes(&mut workbook, &NOTES)?;
    Ok(workbook)
}

fn join_values<'a>(values: impl Iterator<Item = &'a str>) -> String {
    values.collect::<Vec<_>>().join(", ")
}

/// A checked row of the file.
enum Action {
    Create { name: String, active: bool, values: Vec<String> },
    Update(UpdateOptionGroup),
}

struct Plan {
    preview: ImportPreview,
    actions: Vec<Action>,
}

fn plan(rows: &[SheetRow], groups: &[OptionGroup]) -> Plan {
    let by_id: HashMap<i64, &OptionGroup> = groups.iter().map(|g| (g.id, g)).collect();
    let mut plan = Plan {
        preview: ImportPreview { created: Vec::new(), updated: Vec::new(), unchanged: 0, errors: Vec::new() },
        actions: Vec::new(),
    };
    let mut seen_ids = HashSet::new();
    // Every name once in the end: of the rows, and of the groups not in the file.
    let mut names_in_file: HashMap<String, u32> = HashMap::new();
    let ids_in_file: HashSet<i64> = rows.iter().filter_map(|r| r.text(ID).parse().ok()).collect();

    for row in rows {
        let mut errors = Vec::new();
        let existing = match row.text(ID) {
            "" => None,
            text => {
                let found = text.parse().ok().and_then(|id: i64| by_id.get(&id).copied());
                match found {
                    None => errors.push(format!("ID {text} gibt es nicht. Für neue Variantengruppen das Feld leer lassen")),
                    Some(group) if !seen_ids.insert(group.id) => errors.push(format!("ID {text} kommt mehrfach vor")),
                    Some(_) => {}
                }
                found
            }
        };

        let name = row.text(NAME).to_string();
        if name.is_empty() {
            errors.push("Name fehlt".into());
        } else {
            let key = name.to_lowercase();
            if let Some(other_row) = names_in_file.insert(key.clone(), row.number) {
                errors.push(format!("Name «{name}» steht schon in Zeile {other_row}"));
            }
            if let Some(other) = groups.iter().find(|g| {
                g.name.to_lowercase() == key && !ids_in_file.contains(&g.id) && existing.is_none_or(|e| e.id != g.id)
            }) {
                errors.push(format!("Variantengruppe «{}» gibt es bereits (ID {})", other.name, other.id));
            }
        }

        let values = match row.text(VALUES) {
            "" => {
                errors.push("Werte fehlen".into());
                None
            }
            text => match validate_values(text.split(',')) {
                Ok(values) => Some(values),
                Err(err) => {
                    errors.push(err.to_string());
                    None
                }
            },
        };
        let active = workbook::parse_flag(row.text(ACTIVE), true);
        if active.is_none() {
            errors.push(format!("{ACTIVE}: «{}» ist weder Ja noch Nein", row.text(ACTIVE)));
        }

        let (Some(values), Some(active), true) = (values, active, errors.is_empty()) else {
            plan.preview.errors.extend(errors.into_iter().map(|message| ImportRowError { row: row.number, message }));
            continue;
        };

        let Some(group) = existing else {
            plan.preview.created.push(ImportChange {
                row: row.number,
                label: format!("{name}: {}", join_values(values.iter().map(String::as_str))),
                changes: Vec::new(),
            });
            plan.actions.push(Action::Create { name, active, values });
            continue;
        };

        // Matched by spelling, not case; values missing from the file stay.
        let mut inputs: Vec<OptionValueInput> = values
            .iter()
            .map(|value| OptionValueInput {
                id: group.values.iter().find(|v| v.value.to_lowercase() == value.to_lowercase()).map(|v| v.id),
                value: value.clone(),
            })
            .collect();
        for stored in &group.values {
            if !inputs.iter().any(|input| input.id == Some(stored.id)) {
                inputs.push(OptionValueInput { id: Some(stored.id), value: stored.value.clone() });
            }
        }
        let update = match validate_update(group, UpdateOptionGroup { id: group.id, name, active, values: inputs }) {
            Ok(update) => update,
            Err(err) => {
                plan.preview.errors.push(ImportRowError { row: row.number, message: err.to_string() });
                continue;
            }
        };

        let mut changes = Vec::new();
        if group.name != update.name {
            changes.push(format!("{NAME}: {} → {}", group.name, update.name));
        }
        let old_values = join_values(group.values.iter().map(|v| v.value.as_str()));
        let new_values = join_values(update.values.iter().map(|v| v.value.as_str()));
        if old_values != new_values {
            changes.push(format!("{VALUES}: {old_values} → {new_values}"));
        }
        if group.active != update.active {
            changes.push(format!("{ACTIVE}: {} → {}", flag_text(group.active), flag_text(update.active)));
        }
        if changes.is_empty() {
            plan.preview.unchanged += 1;
        } else {
            plan.preview.updated.push(ImportChange { row: row.number, label: group.name.clone(), changes });
            plan.actions.push(Action::Update(update));
        }
    }
    plan
}

async fn load_plan(pool: &SqlitePool, path: &Path) -> Result<Plan, AppError> {
    let rows = workbook::read_sheet(path, SHEET, &TEMPLATE, &[])?;
    let groups = OptionGroupRepository::list(pool).await?;
    Ok(plan(&rows, &groups))
}

pub async fn preview(pool: &SqlitePool, path: &Path) -> Result<ImportPreview, AppError> {
    Ok(load_plan(pool, path).await?.preview)
}

/// Takes over the file in one transaction: all of it, or nothing.
pub async fn apply(pool: &SqlitePool, path: &Path) -> Result<ImportResult, AppError> {
    let plan = load_plan(pool, path).await?;
    if !plan.preview.errors.is_empty() {
        return Err(AppError::Validation("Die Datei enthält Fehler, es wurde nichts übernommen".into()));
    }
    let mut tx = pool.begin().await?;
    // Names out of the way first, so groups can swap names within the file.
    for action in &plan.actions {
        if let Action::Update(update) = action {
            sqlx::query("UPDATE option_group SET name = char(1) || id WHERE id = ?")
                .bind(update.id)
                .execute(&mut *tx)
                .await?;
        }
    }
    for action in &plan.actions {
        match action {
            Action::Create { name, active, values } => {
                OptionGroupRepository::create_in(&mut tx, name, *active, values).await?;
            }
            Action::Update(update) => OptionGroupRepository::update_in(&mut tx, update).await?,
        }
    }
    tx.commit().await?;
    Ok(ImportResult { created: plan.preview.created.len(), updated: plan.preview.updated.len() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::article::repository::ArticleRepository;
    use crate::features::excel::workbook::tests::write_test_file;

    fn with_pool(test: impl AsyncFnOnce(&SqlitePool, &Path)) {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let dir = std::env::temp_dir().join(format!("tiny-sales-test-{}", uuid::Uuid::new_v4()));
            let pool = crate::db::connect_and_migrate(&dir.join("tiny-sales.db")).await.unwrap();
            sqlx::raw_sql(
                "INSERT INTO product_group (id, name) VALUES (1, 'Shirts');
                 INSERT INTO option_group (id, name) VALUES (1, 'Farbe'), (2, 'Grösse');
                 INSERT INTO option_value (id, option_group_id, value, position)
                     VALUES (1, 1, 'Rot', 0), (2, 1, 'Grün', 1), (3, 2, 'M', 0);
                 INSERT INTO article_variant_group (id, base_name) VALUES (1, 'Shirt');
                 INSERT INTO article (id, code, name, product_group_id, price_cents, variant_group_id)
                     VALUES (1, 'K7Q2XM', 'Shirt - Grün', 1, 2500, 1);
                 INSERT INTO article_option_value (article_id, position, option_value_id) VALUES (1, 0, 2);",
            )
            .execute(&pool)
            .await
            .unwrap();
            test(&pool, &dir).await;
            pool.close().await;
            let _ = std::fs::remove_dir_all(&dir);
        });
    }

    fn write(path: &Path, rows: &[Vec<&str>]) {
        write_test_file(path, SHEET, &TEMPLATE, rows);
    }

    #[test]
    fn exported_file_can_be_imported_without_changes() {
        with_pool(async |pool, dir| {
            let path = dir.join("variantengruppen.xlsx");
            export(pool, &path).await.unwrap();
            let preview = preview(pool, &path).await.unwrap();
            assert!(preview.errors.is_empty(), "{:?}", preview.errors);
            assert_eq!((preview.created.len(), preview.updated.len(), preview.unchanged), (0, 0, 2));
        });
    }

    #[test]
    fn imports_new_groups_and_values_and_keeps_missing_ones() {
        with_pool(async |pool, dir| {
            let path = dir.join("variantengruppen.xlsx");
            write(
                &path,
                &[
                    vec!["1", "Farbe", "Blau, grün , Rot", ""],
                    vec!["", "Folie", "Glitzer, Rot, Blau", ""],
                    vec!["2", "Grösse", "M", "Nein"],
                ],
            );
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors.is_empty(), "{:?}", check.errors);
            assert_eq!((check.created.len(), check.updated.len(), check.unchanged), (1, 2, 0));
            assert_eq!(check.updated[0].changes, vec!["Werte: Rot, Grün → Blau, grün, Rot".to_string()]);

            apply(pool, &path).await.unwrap();
            let groups = OptionGroupRepository::list(pool).await.unwrap();
            let values = |name: &str| -> Vec<String> {
                groups.iter().find(|g| g.name == name).unwrap().values.iter().map(|v| v.value.clone()).collect()
            };
            assert_eq!(values("Farbe"), vec!["Blau", "grün", "Rot"]);
            assert_eq!(values("Folie"), vec!["Glitzer", "Rot", "Blau"]);
            assert!(!groups.iter().find(|g| g.name == "Grösse").unwrap().active);
            // The variant's value was re-spelled, and so was its name.
            assert_eq!(ArticleRepository::find_by_id(pool, 1).await.unwrap().unwrap().name, "Shirt - grün");

            // A value left out stays, at the end.
            write(&path, &[vec!["1", "Farbe", "Rot", ""]]);
            apply(pool, &path).await.unwrap();
            let farbe = OptionGroupRepository::find_by_id(pool, 1).await.unwrap().unwrap();
            let values: Vec<&str> = farbe.values.iter().map(|v| v.value.as_str()).collect();
            assert_eq!(values, vec!["Rot", "Blau", "grün"]);
        });
    }

    #[test]
    fn invalid_rows_keep_the_whole_file_out() {
        with_pool(async |pool, dir| {
            let path = dir.join("variantengruppen.xlsx");
            write(
                &path,
                &[
                    vec!["", "Muster", "A, B", ""],
                    vec!["", "farbe", "X", ""],
                    vec!["9", "Neu", "X", ""],
                    vec!["", "Leer", "", ""],
                    vec!["", "Doppelt", "S, s", "vielleicht"],
                    vec!["", "Muster", "C", ""],
                ],
            );
            let check = preview(pool, &path).await.unwrap();
            let rows: Vec<u32> = check.errors.iter().map(|e| e.row).collect();
            assert_eq!(rows, vec![3, 4, 5, 6, 6, 7], "{:?}", check.errors);
            assert!(apply(pool, &path).await.is_err());
            assert_eq!(OptionGroupRepository::list(pool).await.unwrap().len(), 2);
        });
    }

    #[test]
    fn groups_can_swap_names_within_a_file() {
        with_pool(async |pool, dir| {
            let path = dir.join("variantengruppen.xlsx");
            write(&path, &[vec!["1", "Grösse", "Rot, Grün", ""], vec!["2", "Farbe", "M", ""]]);
            let check = preview(pool, &path).await.unwrap();
            assert!(check.errors.is_empty(), "{:?}", check.errors);
            apply(pool, &path).await.unwrap();
            assert_eq!(OptionGroupRepository::find_by_id(pool, 1).await.unwrap().unwrap().name, "Grösse");
        });
    }
}
