use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("Datenbankfehler: {0}")]
    Database(#[from] sqlx::Error),
    #[error("Migrationsfehler: {0}")]
    Migration(#[from] sqlx::migrate::MigrateError),
    #[error("Konfigurationsfehler: {0}")]
    Config(String),
    #[error("Nicht gefunden: {0}")]
    NotFound(String),
    #[error("Ungueltige Eingabe: {0}")]
    Validation(String),
    #[error("Bondrucker: {0}")]
    Printer(String),
    /// From or about the main till this computer is connected to; the
    /// message is complete as it is.
    #[error("{0}")]
    Remote(String),
    /// Someone else got there first, e.g. another till completed the sale;
    /// the message is complete as it is.
    #[error("{0}")]
    Conflict(String),
}

// Tauri serializes command errors as JSON to the frontend - for that,
// AppError needs to implement Serialize. We only pass along the error
// message, no internal details (e.g. stack traces).
impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}
