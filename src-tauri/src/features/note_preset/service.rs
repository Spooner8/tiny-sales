use sqlx::SqlitePool;

use crate::error::AppError;

use super::model::{NewNotePreset, NotePreset, UpdateNotePreset};
use super::repository::NotePresetRepository;

/// As long as the phone page lets a note be.
const MAX_LENGTH: usize = 100;

/// Rules for the texts to pick from: not empty, not too long, each only once.
pub struct NotePresetService;

impl NotePresetService {
    pub async fn list(pool: &SqlitePool) -> Result<Vec<NotePreset>, AppError> {
        NotePresetRepository::list(pool).await
    }

    pub async fn create(pool: &SqlitePool, input: NewNotePreset) -> Result<NotePreset, AppError> {
        let text = Self::validate(&input.text)?;
        if NotePresetRepository::text_exists(pool, &text, None).await? {
            return Err(AppError::Validation(format!("Zusatztext \"{text}\" existiert bereits")));
        }
        NotePresetRepository::create(pool, &NewNotePreset { text }).await
    }

    pub async fn update(pool: &SqlitePool, input: UpdateNotePreset) -> Result<NotePreset, AppError> {
        let text = Self::validate(&input.text)?;
        if NotePresetRepository::text_exists(pool, &text, Some(input.id)).await? {
            return Err(AppError::Validation(format!("Zusatztext \"{text}\" existiert bereits")));
        }
        NotePresetRepository::update(pool, &UpdateNotePreset { text, ..input }).await
    }

    pub async fn deactivate(pool: &SqlitePool, id: i64) -> Result<(), AppError> {
        NotePresetRepository::deactivate(pool, id).await
    }

    fn validate(text: &str) -> Result<String, AppError> {
        let trimmed = text.trim().to_string();
        if trimmed.is_empty() {
            return Err(AppError::Validation("Text darf nicht leer sein".into()));
        }
        if trimmed.chars().count() > MAX_LENGTH {
            return Err(AppError::Validation(format!("Text darf höchstens {MAX_LENGTH} Zeichen lang sein")));
        }
        Ok(trimmed)
    }
}

#[cfg(test)]
mod tests {
    use sqlx::sqlite::SqlitePoolOptions;

    use super::*;

    #[test]
    fn texts_are_trimmed_and_unique() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let pool = SqlitePoolOptions::new().max_connections(1).connect("sqlite::memory:").await.unwrap();
            sqlx::migrate!("./migrations").run(&pool).await.unwrap();

            let created = NotePresetService::create(&pool, NewNotePreset { text: "  Name:  ".into() }).await.unwrap();
            assert_eq!(created.text, "Name:");
            assert!(NotePresetService::create(&pool, NewNotePreset { text: "Name:".into() }).await.is_err());
            assert!(NotePresetService::create(&pool, NewNotePreset { text: "   ".into() }).await.is_err());
            assert!(NotePresetService::create(&pool, NewNotePreset { text: "x".repeat(101) }).await.is_err());

            let other = NotePresetService::create(&pool, NewNotePreset { text: "Farbe:".into() }).await.unwrap();
            // Its own text again is no duplicate; another one's is.
            let same = UpdateNotePreset { id: other.id, text: "Farbe:".into(), active: false };
            assert!(!NotePresetService::update(&pool, same).await.unwrap().active);
            let clash = UpdateNotePreset { id: other.id, text: "Name:".into(), active: true };
            assert!(NotePresetService::update(&pool, clash).await.is_err());

            NotePresetService::deactivate(&pool, created.id).await.unwrap();
            assert_eq!(NotePresetService::list(&pool).await.unwrap().iter().filter(|p| p.active).count(), 0);
        });
    }
}
