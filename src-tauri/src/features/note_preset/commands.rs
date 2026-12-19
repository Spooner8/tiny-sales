use tauri::State;

use crate::error::AppError;
use crate::state::AppState;

use super::model::{NewNotePreset, NotePreset, UpdateNotePreset};
use super::service::NotePresetService;

#[tauri::command]
pub async fn list_note_presets(state: State<'_, AppState>) -> Result<Vec<NotePreset>, AppError> {
    let pool = state.pool().await?;
    NotePresetService::list(&pool).await
}

#[tauri::command]
pub async fn create_note_preset(state: State<'_, AppState>, input: NewNotePreset) -> Result<NotePreset, AppError> {
    let pool = state.pool().await?;
    NotePresetService::create(&pool, input).await
}

#[tauri::command]
pub async fn update_note_preset(state: State<'_, AppState>, input: UpdateNotePreset) -> Result<NotePreset, AppError> {
    let pool = state.pool().await?;
    NotePresetService::update(&pool, input).await
}

#[tauri::command]
pub async fn deactivate_note_preset(state: State<'_, AppState>, id: i64) -> Result<(), AppError> {
    let pool = state.pool().await?;
    NotePresetService::deactivate(&pool, id).await
}
