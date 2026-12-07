use std::collections::HashMap;

use sqlx::{FromRow, SqlitePool};

use crate::error::AppError;
use crate::features::article::repository::ArticleRepository;

use super::model::{OptionGroup, OptionValue, UpdateOptionGroup};

#[derive(FromRow)]
struct OptionGroupRow {
    id: i64,
    name: String,
    active: bool,
}

#[derive(FromRow)]
struct OptionValueRow {
    id: i64,
    option_group_id: i64,
    value: String,
    article_count: i64,
}

/// SQL only; the rules live in OptionGroupService.
pub struct OptionGroupRepository;

impl OptionGroupRepository {
    pub async fn list(pool: &SqlitePool) -> Result<Vec<OptionGroup>, AppError> {
        let groups = sqlx::query_as::<_, OptionGroupRow>("SELECT id, name, active FROM option_group ORDER BY name")
            .fetch_all(pool)
            .await?;
        let values = sqlx::query_as::<_, OptionValueRow>(
            "SELECT option_value.id, option_value.option_group_id, option_value.value,
                    (SELECT COUNT(*) FROM article_option_value WHERE option_value_id = option_value.id) as article_count
             FROM option_value
             ORDER BY option_value.option_group_id, option_value.position",
        )
        .fetch_all(pool)
        .await?;

        let mut values_by_group: HashMap<i64, Vec<OptionValue>> = HashMap::new();
        for row in values {
            values_by_group.entry(row.option_group_id).or_default().push(OptionValue {
                id: row.id,
                value: row.value,
                article_count: row.article_count,
            });
        }
        Ok(groups
            .into_iter()
            .map(|g| OptionGroup {
                values: values_by_group.remove(&g.id).unwrap_or_default(),
                id: g.id,
                name: g.name,
                active: g.active,
            })
            .collect())
    }

    pub async fn find_by_id(pool: &SqlitePool, id: i64) -> Result<Option<OptionGroup>, AppError> {
        Ok(Self::list(pool).await?.into_iter().find(|g| g.id == id))
    }

    /// Not case sensitive. Compared here because SQLite's NOCASE only folds
    /// A to Z, not umlauts.
    pub async fn name_exists(pool: &SqlitePool, name: &str, exclude_id: Option<i64>) -> Result<bool, AppError> {
        let names: Vec<String> = sqlx::query_scalar("SELECT name FROM option_group WHERE id != ?")
            .bind(exclude_id.unwrap_or(0))
            .fetch_all(pool)
            .await?;
        let name = name.to_lowercase();
        Ok(names.iter().any(|n| n.to_lowercase() == name))
    }

    pub async fn create(pool: &SqlitePool, name: &str, values: &[String]) -> Result<OptionGroup, AppError> {
        let mut tx = pool.begin().await?;
        let id = Self::create_in(&mut tx, name, true, values).await?;
        tx.commit().await?;
        Self::find_by_id(pool, id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Variantengruppe {id} nach dem Anlegen nicht gefunden")))
    }

    pub async fn create_in(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        name: &str,
        active: bool,
        values: &[String],
    ) -> Result<i64, AppError> {
        let id = sqlx::query("INSERT INTO option_group (name, active) VALUES (?, ?)")
            .bind(name)
            .bind(active)
            .execute(&mut **tx)
            .await?
            .last_insert_rowid();
        for (position, value) in values.iter().enumerate() {
            sqlx::query("INSERT INTO option_value (option_group_id, value, position) VALUES (?, ?, ?)")
                .bind(id)
                .bind(value)
                .bind(position as i64)
                .execute(&mut **tx)
                .await?;
        }
        Ok(id)
    }

    pub async fn update(pool: &SqlitePool, input: &UpdateOptionGroup) -> Result<OptionGroup, AppError> {
        let mut tx = pool.begin().await?;
        Self::update_in(&mut tx, input).await?;
        tx.commit().await?;
        Self::find_by_id(pool, input.id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Variantengruppe {} nicht gefunden", input.id)))
    }

    /// Saves name, flag and values in the given order. Values left out are
    /// deleted, so the service makes sure no article uses them. Articles
    /// named after a renamed value get their new name.
    pub async fn update_in(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        input: &UpdateOptionGroup,
    ) -> Result<(), AppError> {
        sqlx::query("UPDATE option_group SET name = ?, active = ? WHERE id = ?")
            .bind(&input.name)
            .bind(input.active)
            .bind(input.id)
            .execute(&mut **tx)
            .await?;

        let kept: Vec<i64> = input.values.iter().filter_map(|v| v.id).collect();
        let existing: Vec<i64> = sqlx::query_scalar("SELECT id FROM option_value WHERE option_group_id = ?")
            .bind(input.id)
            .fetch_all(&mut **tx)
            .await?;
        for id in existing.iter().filter(|id| !kept.contains(id)) {
            sqlx::query("DELETE FROM option_value WHERE id = ?").bind(id).execute(&mut **tx).await?;
        }
        // Out of the way first, so swapping or re-spelling values doesn't
        // collide with the unique value per group on the way.
        sqlx::query("UPDATE option_value SET value = char(1) || id WHERE option_group_id = ?")
            .bind(input.id)
            .execute(&mut **tx)
            .await?;
        for (position, value) in input.values.iter().enumerate() {
            match value.id {
                Some(id) => {
                    sqlx::query("UPDATE option_value SET value = ?, position = ? WHERE id = ? AND option_group_id = ?")
                        .bind(&value.value)
                        .bind(position as i64)
                        .bind(id)
                        .bind(input.id)
                        .execute(&mut **tx)
                        .await?;
                }
                None => {
                    sqlx::query("INSERT INTO option_value (option_group_id, value, position) VALUES (?, ?, ?)")
                        .bind(input.id)
                        .bind(&value.value)
                        .bind(position as i64)
                        .execute(&mut **tx)
                        .await?;
                }
            }
        }
        ArticleRepository::refresh_names_using_option_group(tx, input.id).await
    }

    pub async fn deactivate(pool: &SqlitePool, id: i64) -> Result<(), AppError> {
        sqlx::query("UPDATE option_group SET active = 0 WHERE id = ?")
            .bind(id)
            .execute(pool)
            .await?;
        Ok(())
    }
}
