use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

use serde_json::json;

use crate::error::AppError;
use crate::features::devices::remote_link;
use crate::pdf;
use crate::state::AppState;

use super::model::{InvoiceDetail, InvoiceOverview, InvoiceReminder, InvoiceReminderDetail};
use super::qr_bill;
use super::service::InvoiceService;

#[tauri::command]
pub async fn list_invoices(state: State<'_, AppState>) -> Result<Vec<InvoiceOverview>, AppError> {
    let pool = state.pool().await?;
    InvoiceService::list_overview(&pool).await
}

#[tauri::command]
pub async fn get_invoice(state: State<'_, AppState>, id: i64) -> Result<InvoiceDetail, AppError> {
    let pool = state.pool().await?;
    InvoiceService::get(&pool, id).await
}

// The PDF commands run where the user is, also on a computer connected to a
// main till: printing and opening happen there, the PDF is stored with the
// data on the main till.

/// Prints the invoice the calling window currently shows to PDF and stores
/// it, unless a PDF was stored before.
#[tauri::command]
pub async fn store_invoice_pdf(window: WebviewWindow, state: State<'_, AppState>, id: i64) -> Result<(), AppError> {
    if let Some(remote) = remote_link(window.app_handle()) {
        if remote.call::<bool>("invoice_pdf_exists", json!({ "id": id })).await? {
            return Ok(());
        }
        let pdf = pdf::print_to_pdf(&window).await?;
        return remote.call::<()>("put_invoice_pdf", json!({ "id": id, "pdf": pdf })).await;
    }
    // The database stays unlocked while printing, which takes a moment.
    if InvoiceService::has_pdf(&*state.pool().await?, id).await? {
        return Ok(());
    }
    let pdf = pdf::print_to_pdf(&window).await?;
    let pool = state.pool().await?;
    InvoiceService::store_pdf(&pool, id, &pdf).await
}

/// Opens the stored PDF in the default PDF viewer.
#[tauri::command]
pub async fn open_invoice_pdf(app: AppHandle, state: State<'_, AppState>, id: i64) -> Result<(), AppError> {
    let pdf = invoice_pdf(&app, &state, id).await?;
    open_pdf(&app, &pdf, &format!("Rechnung-{}.pdf", qr_bill::invoice_number(id)))
}

fn open_pdf(app: &AppHandle, pdf: &[u8], file_name: &str) -> Result<(), AppError> {
    let dir = std::env::temp_dir().join("tiny-sales");
    let path = dir.join(file_name);
    std::fs::create_dir_all(&dir)
        .and_then(|()| std::fs::write(&path, pdf))
        .map_err(|err| AppError::Config(format!("PDF konnte nicht geschrieben werden: {err}")))?;
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|err| AppError::Config(format!("PDF konnte nicht geöffnet werden: {err}")))
}

async fn invoice_pdf(app: &AppHandle, state: &State<'_, AppState>, id: i64) -> Result<Vec<u8>, AppError> {
    match remote_link(app) {
        Some(remote) => remote.call("get_invoice_pdf", json!({ "id": id })).await,
        None => InvoiceService::pdf(&*state.pool().await?, id).await,
    }
}

async fn reminder_pdf(app: &AppHandle, state: &State<'_, AppState>, id: i64) -> Result<(Vec<u8>, String), AppError> {
    match remote_link(app) {
        Some(remote) => remote.call("get_invoice_reminder_pdf", json!({ "id": id })).await,
        None => InvoiceService::reminder_pdf(&*state.pool().await?, id).await,
    }
}

/// Writes the stored PDF to `path`, chosen by the user.
#[tauri::command]
pub async fn save_invoice_pdf(app: AppHandle, state: State<'_, AppState>, id: i64, path: String) -> Result<(), AppError> {
    let pdf = invoice_pdf(&app, &state, id).await?;
    std::fs::write(&path, pdf).map_err(|err| AppError::Config(format!("PDF konnte nicht gespeichert werden: {err}")))
}

/// Withdraws an unpaid invoice; returns its order, which is open again.
#[tauri::command]
pub async fn cancel_invoice(state: State<'_, AppState>, id: i64) -> Result<i64, AppError> {
    let pool = state.pool().await?;
    InvoiceService::cancel(&pool, id).await
}

#[tauri::command]
pub async fn set_invoice_paid_on(
    state: State<'_, AppState>,
    id: i64,
    paid_on: Option<String>,
) -> Result<(), AppError> {
    let pool = state.pool().await?;
    InvoiceService::set_paid_on(&pool, id, paid_on).await
}

#[tauri::command]
pub async fn create_invoice_reminder(state: State<'_, AppState>, invoice_id: i64) -> Result<InvoiceReminder, AppError> {
    let pool = state.pool().await?;
    InvoiceService::create_reminder(&pool, invoice_id).await
}

#[tauri::command]
pub async fn get_invoice_reminder(state: State<'_, AppState>, id: i64) -> Result<InvoiceReminderDetail, AppError> {
    let pool = state.pool().await?;
    InvoiceService::get_reminder(&pool, id).await
}

/// Prints the reminder the calling window currently shows to PDF and stores
/// it, unless a PDF was stored before.
#[tauri::command]
pub async fn store_invoice_reminder_pdf(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
) -> Result<(), AppError> {
    if let Some(remote) = remote_link(window.app_handle()) {
        if remote.call::<bool>("invoice_reminder_pdf_exists", json!({ "id": id })).await? {
            return Ok(());
        }
        let pdf = pdf::print_to_pdf(&window).await?;
        return remote.call::<()>("put_invoice_reminder_pdf", json!({ "id": id, "pdf": pdf })).await;
    }
    // The database stays unlocked while printing, which takes a moment.
    if InvoiceService::reminder_has_pdf(&*state.pool().await?, id).await? {
        return Ok(());
    }
    let pdf = pdf::print_to_pdf(&window).await?;
    let pool = state.pool().await?;
    InvoiceService::store_reminder_pdf(&pool, id, &pdf).await
}

#[tauri::command]
pub async fn open_invoice_reminder_pdf(app: AppHandle, state: State<'_, AppState>, id: i64) -> Result<(), AppError> {
    let (pdf, file_name) = reminder_pdf(&app, &state, id).await?;
    open_pdf(&app, &pdf, &file_name)
}

#[tauri::command]
pub async fn save_invoice_reminder_pdf(
    app: AppHandle,
    state: State<'_, AppState>,
    id: i64,
    path: String,
) -> Result<(), AppError> {
    let (pdf, _) = reminder_pdf(&app, &state, id).await?;
    std::fs::write(&path, pdf).map_err(|err| AppError::Config(format!("PDF konnte nicht gespeichert werden: {err}")))
}
