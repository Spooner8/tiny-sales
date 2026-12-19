use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

use crate::error::AppError;
use crate::features::card_terminal::model::{CardTerminalConfig, PendingCardPayment, PendingCardRefund};
use crate::features::devices::model::{RemoteConfig, SharingConfig};
use crate::features::receipt_printer::model::ReceiptPrinterSettings;

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct AppConfig {
    /// Path of the production database. Never points at the dev database,
    /// even while test mode is active.
    pub db_path: Option<String>,
    pub receipt_paper_size: Option<String>,
    #[serde(default)]
    pub test_mode: bool,
    /// Per computer: each one sharing a database has its own printer.
    #[serde(default)]
    pub receipt_printer: ReceiptPrinterSettings,
    /// Per computer: each one has its own card terminal (and its key, which
    /// only this Windows user can read).
    #[serde(default)]
    pub card_terminal: CardTerminalConfig,
    /// Card payments started at the terminal and not booked yet.
    #[serde(default)]
    pub card_payments: Vec<PendingCardPayment>,
    /// Access of providers that were switched away from: kept (encrypted, like
    /// the chosen one) to refund the payments they took.
    #[serde(default)]
    pub other_card_terminals: Vec<CardTerminalConfig>,
    /// Refunds at the card terminal's provider that aren't done.
    #[serde(default)]
    pub card_refunds: Vec<PendingCardRefund>,
    /// This computer as the main till other devices connect to.
    #[serde(default)]
    pub sharing: SharingConfig,
    /// This computer connected to a main till instead of its own database.
    #[serde(default)]
    pub remote: Option<RemoteConfig>,
}

/// Serialises read-modify-write of the config file between the device
/// connections, which change it from background tasks, and everything else.
static CONFIG_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Loads the config, lets `change` modify it and saves it, without another
/// `update_config` slipping in between.
pub fn update_config<T>(app: &AppHandle, change: impl FnOnce(&mut AppConfig) -> T) -> Result<T, AppError> {
    let _guard = CONFIG_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut config = load_config(app)?;
    let result = change(&mut config);
    save_config(app, &config)?;
    Ok(result)
}

fn config_file_path(app: &AppHandle) -> Result<PathBuf, AppError> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::Config(e.to_string()))?;
    std::fs::create_dir_all(&dir).map_err(|e| AppError::Config(e.to_string()))?;
    Ok(dir.join("config.json"))
}

pub fn load_config(app: &AppHandle) -> Result<AppConfig, AppError> {
    let path = config_file_path(app)?;
    if !path.exists() {
        return Ok(AppConfig::default());
    }
    let data = std::fs::read_to_string(&path).map_err(|e| AppError::Config(e.to_string()))?;
    serde_json::from_str(&data).map_err(|e| AppError::Config(e.to_string()))
}

pub fn save_config(app: &AppHandle, config: &AppConfig) -> Result<(), AppError> {
    let path = config_file_path(app)?;
    let data =
        serde_json::to_string_pretty(config).map_err(|e| AppError::Config(e.to_string()))?;
    std::fs::write(&path, data).map_err(|e| AppError::Config(e.to_string()))
}

pub fn default_db_path(app: &AppHandle) -> Result<PathBuf, AppError> {
    Ok(app_data_dir(app)?.join("tiny-sales.db"))
}

/// The configured production database, falling back to the default location.
pub fn prod_db_path(app: &AppHandle, config: &AppConfig) -> Result<PathBuf, AppError> {
    match config.db_path.as_deref() {
        Some(p) if !p.is_empty() => Ok(PathBuf::from(p)),
        _ => default_db_path(app),
    }
}

/// The test-mode database always lives locally in the app data dir, so
/// playing around never touches a production database on e.g. a NAS.
pub fn dev_db_path(app: &AppHandle) -> Result<PathBuf, AppError> {
    Ok(app_data_dir(app)?.join("tiny-sales-dev.db"))
}

/// The database to open for the given mode.
pub fn active_db_path(app: &AppHandle, config: &AppConfig) -> Result<PathBuf, AppError> {
    if config.test_mode {
        dev_db_path(app)
    } else {
        prod_db_path(app, config)
    }
}

fn app_data_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    app.path()
        .app_data_dir()
        .map_err(|e| AppError::Config(e.to_string()))
}
