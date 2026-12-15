use tauri::State;

use crate::error::AppError;
use crate::state::AppState;

use super::model::{Article, NewArticle, NewArticleVariants, UpdateArticle};
use super::service::ArticleService;

#[tauri::command]
pub async fn list_articles(state: State<'_, AppState>) -> Result<Vec<Article>, AppError> {
    let pool = state.pool().await?;
    ArticleService::list(&pool).await
}

#[tauri::command]
pub async fn create_article(
    state: State<'_, AppState>,
    input: NewArticle,
) -> Result<Article, AppError> {
    let pool = state.pool().await?;
    ArticleService::create(&pool, input).await
}

#[tauri::command]
pub async fn update_article(
    state: State<'_, AppState>,
    input: UpdateArticle,
) -> Result<Article, AppError> {
    let pool = state.pool().await?;
    ArticleService::update(&pool, input).await
}

/// The checkout's favorite buttons, in this order.
#[tauri::command]
pub async fn set_article_favorites(state: State<'_, AppState>, article_ids: Vec<i64>) -> Result<(), AppError> {
    let pool = state.pool().await?;
    ArticleService::set_favorites(&pool, article_ids).await
}

#[tauri::command]
pub async fn deactivate_article(state: State<'_, AppState>, id: i64) -> Result<(), AppError> {
    let pool = state.pool().await?;
    ArticleService::deactivate(&pool, id).await
}

#[tauri::command]
pub async fn create_article_variants(
    state: State<'_, AppState>,
    input: NewArticleVariants,
) -> Result<Vec<Article>, AppError> {
    let pool = state.pool().await?;
    ArticleService::create_variants(&pool, input).await
}
