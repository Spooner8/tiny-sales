use sqlx::SqlitePool;

use crate::error::AppError;

use super::model::{NewNotePreset, NotePreset, UpdateNotePreset};

/// Pure data access for the texts to pick from; the rules are in NotePresetService.
pub struct NotePresetRepository;

impl NotePresetRepository {
    pub async fn list(pool: &SqlitePool) -> Result<Vec<NotePreset>, AppError> {
        Ok(sqlx::query_as::<_, NotePreset>("SELECT id, text, active FROM note_preset ORDER BY text")
            .fetch_all(pool)
            .await?)
    }

    pub async fn find_by_id(pool: &SqlitePool, id: i64) -> Result<Option<NotePreset>, AppError> {
        Ok(sqlx::query_as::<_, NotePreset>("SELECT id, text, active FROM note_preset WHERE id = ?")
            .bind(id)
            .fetch_optional(pool)
            .await?)
    }

    pub async fn text_exists(pool: &SqlitePool, text: &str, exclude_id: Option<i64>) -> Result<bool, AppError> {
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM note_preset WHERE text = ? AND id != ?")
            .bind(text)
            .bind(exclude_id.unwrap_or(0))
            .fetch_one(pool)
            .await?;
        Ok(count > 0)
    }

    pub async fn create(pool: &SqlitePool, input: &NewNotePreset) -> Result<NotePreset, AppError> {
        let id = sqlx::query("INSERT INTO note_preset (text, active) VALUES (?, 1)")
            .bind(&input.text)
            .execute(pool)
            .await?
            .last_insert_rowid();
        Self::find_by_id(pool, id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Zusatztext {id} nach dem Anlegen nicht gefunden")))
    }

    pub async fn update(pool: &SqlitePool, input: &UpdateNotePreset) -> Result<NotePreset, AppError> {
        sqlx::query("UPDATE note_preset SET text = ?, active = ? WHERE id = ?")
            .bind(&input.text)
            .bind(input.active)
            .bind(input.id)
            .execute(pool)
            .await?;
        Self::find_by_id(pool, input.id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Zusatztext {} nicht gefunden", input.id)))
    }

    pub async fn deactivate(pool: &SqlitePool, id: i64) -> Result<(), AppError> {
        sqlx::query("UPDATE note_preset SET active = 0 WHERE id = ?").bind(id).execute(pool).await?;
        Ok(())
    }
}
