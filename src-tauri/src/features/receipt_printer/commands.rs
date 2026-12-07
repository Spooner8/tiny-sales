use tauri::AppHandle;

use crate::config;
use crate::error::AppError;

use super::model::{PrinterPorts, ReceiptDocument, ReceiptPreview, ReceiptPrinterSettings};
use super::service::ReceiptPrinterService;

// Printing talks to the spooler or a COM port and can take a moment, so it
// runs off the async runtime's worker threads.
async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|err| AppError::Printer(err.to_string()))?
}

#[tauri::command]
pub async fn get_receipt_printer_settings(app: AppHandle) -> Result<ReceiptPrinterSettings, AppError> {
    Ok(config::load_config(&app)?.receipt_printer)
}

#[tauri::command]
pub async fn save_receipt_printer_settings(
    app: AppHandle,
    settings: ReceiptPrinterSettings,
) -> Result<ReceiptPrinterSettings, AppError> {
    ReceiptPrinterService::validate(&settings)?;
    let mut cfg = config::load_config(&app)?;
    cfg.receipt_printer = settings.clone();
    config::save_config(&app, &cfg)?;
    Ok(settings)
}

#[tauri::command]
pub async fn list_receipt_printer_ports() -> Result<PrinterPorts, AppError> {
    blocking(|| Ok(ReceiptPrinterService::ports())).await
}

/// Prints on the configured printer; `open_drawer` also opens the cash drawer, if one is connected.
#[tauri::command]
pub async fn print_receipt(app: AppHandle, document: ReceiptDocument, open_drawer: bool) -> Result<(), AppError> {
    let settings = config::load_config(&app)?.receipt_printer;
    ReceiptPrinterService::require_enabled(&settings)?;
    blocking(move || ReceiptPrinterService::print(&settings, &document, open_drawer)).await
}

/// `document` laid out as the configured printer will print it.
#[tauri::command]
pub async fn preview_receipt(app: AppHandle, document: ReceiptDocument) -> Result<ReceiptPreview, AppError> {
    let settings = config::load_config(&app)?.receipt_printer;
    ReceiptPrinterService::preview(&settings, &document)
}

#[tauri::command]
pub async fn open_cash_drawer(app: AppHandle) -> Result<(), AppError> {
    let settings = config::load_config(&app)?.receipt_printer;
    ReceiptPrinterService::require_enabled(&settings)?;
    blocking(move || ReceiptPrinterService::open_drawer(&settings)).await
}

/// Prints a test page with settings that may not be saved yet.
#[tauri::command]
pub async fn print_receipt_printer_test(settings: ReceiptPrinterSettings) -> Result<(), AppError> {
    blocking(move || ReceiptPrinterService::print_test_page(&settings)).await
}

/// Opens the cash drawer with settings that may not be saved yet.
#[tauri::command]
pub async fn test_cash_drawer(settings: ReceiptPrinterSettings) -> Result<(), AppError> {
    blocking(move || ReceiptPrinterService::open_drawer(&settings)).await
}
