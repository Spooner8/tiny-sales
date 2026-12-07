use std::collections::HashSet;

use sqlx::SqlitePool;

use crate::error::AppError;

use super::model::{NewOptionGroup, OptionGroup, OptionValueInput, UpdateOptionGroup};
use super::repository::OptionGroupRepository;

/// Business rules for option groups ("Variantengruppen"): a unique name,
/// at least one value, no value twice, and values used by articles stay.
pub struct OptionGroupService;

impl OptionGroupService {
    pub async fn list(pool: &SqlitePool) -> Result<Vec<OptionGroup>, AppError> {
        OptionGroupRepository::list(pool).await
    }

    pub async fn create(pool: &SqlitePool, input: NewOptionGroup) -> Result<OptionGroup, AppError> {
        let name = validate_name(&input.name)?;
        if OptionGroupRepository::name_exists(pool, &name, None).await? {
            return Err(AppError::Validation(format!("Variantengruppe «{name}» existiert bereits")));
        }
        let values = validate_values(input.values.iter().map(String::as_str))?;
        OptionGroupRepository::create(pool, &name, &values).await
    }

    pub async fn update(pool: &SqlitePool, input: UpdateOptionGroup) -> Result<OptionGroup, AppError> {
        let current = OptionGroupRepository::find_by_id(pool, input.id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Variantengruppe {} nicht gefunden", input.id)))?;
        let input = validate_update(&current, input)?;
        if OptionGroupRepository::name_exists(pool, &input.name, Some(input.id)).await? {
            return Err(AppError::Validation(format!("Variantengruppe «{}» existiert bereits", input.name)));
        }
        OptionGroupRepository::update(pool, &input).await
    }

    pub async fn deactivate(pool: &SqlitePool, id: i64) -> Result<(), AppError> {
        OptionGroupRepository::deactivate(pool, id).await
    }
}

fn validate_name(name: &str) -> Result<String, AppError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::Validation("Name darf nicht leer sein".into()));
    }
    // The article file writes an option as "Farbe: Rot".
    if name.contains(':') {
        return Err(AppError::Validation(format!("Name «{name}» darf keinen Doppelpunkt enthalten")));
    }
    Ok(name.to_string())
}

/// Trimmed values; at least one, each only once (not case sensitive), and
/// without the separators of the Excel file.
pub fn validate_values<'a>(values: impl Iterator<Item = &'a str>) -> Result<Vec<String>, AppError> {
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    for value in values {
        let value = value.trim();
        if value.is_empty() {
            return Err(AppError::Validation("Ein Wert ist leer".into()));
        }
        // The Excel file lists the values separated by commas.
        if value.contains([',', ';']) {
            return Err(AppError::Validation(format!("Wert «{value}» darf kein Komma oder Semikolon enthalten")));
        }
        if !seen.insert(value.to_lowercase()) {
            return Err(AppError::Validation(format!("Wert «{value}» kommt mehrfach vor")));
        }
        result.push(value.to_string());
    }
    if result.is_empty() {
        return Err(AppError::Validation("Eine Variantengruppe braucht mindestens einen Wert".into()));
    }
    Ok(result)
}

/// Checks an update against the group as it is stored: ids must belong to
/// it, and values that articles use can't be left out. Also used by the
/// Excel import.
pub fn validate_update(current: &OptionGroup, input: UpdateOptionGroup) -> Result<UpdateOptionGroup, AppError> {
    let name = validate_name(&input.name)?;
    let values = validate_values(input.values.iter().map(|v| v.value.as_str()))?;
    for value in &input.values {
        if let Some(id) = value.id {
            if !current.values.iter().any(|v| v.id == id) {
                return Err(AppError::Validation(format!("Wert {id} gehört nicht zu dieser Variantengruppe")));
            }
        }
    }
    for stored in &current.values {
        if stored.article_count > 0 && !input.values.iter().any(|v| v.id == Some(stored.id)) {
            return Err(AppError::Validation(format!(
                "Wert «{}» kann nicht entfernt werden: {} Artikel verwenden ihn",
                stored.value, stored.article_count
            )));
        }
    }
    Ok(UpdateOptionGroup {
        id: input.id,
        name,
        active: input.active,
        values: input
            .values
            .into_iter()
            .zip(values)
            .map(|(input, value)| OptionValueInput { id: input.id, value })
            .collect(),
    })
}
