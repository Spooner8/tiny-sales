use tauri::State;

use crate::error::AppError;
use crate::state::AppState;

use super::model::{NewOptionGroup, OptionGroup, UpdateOptionGroup};
use super::service::OptionGroupService;

#[tauri::command]
pub async fn list_option_groups(state: State<'_, AppState>) -> Result<Vec<OptionGroup>, AppError> {
    let pool = state.pool().await?;
    OptionGroupService::list(&pool).await
}

#[tauri::command]
pub async fn create_option_group(state: State<'_, AppState>, input: NewOptionGroup) -> Result<OptionGroup, AppError> {
    let pool = state.pool().await?;
    OptionGroupService::create(&pool, input).await
}

#[tauri::command]
pub async fn update_option_group(
    state: State<'_, AppState>,
    input: UpdateOptionGroup,
) -> Result<OptionGroup, AppError> {
    let pool = state.pool().await?;
    OptionGroupService::update(&pool, input).await
}

#[tauri::command]
pub async fn deactivate_option_group(state: State<'_, AppState>, id: i64) -> Result<(), AppError> {
    let pool = state.pool().await?;
    OptionGroupService::deactivate(&pool, id).await
}
