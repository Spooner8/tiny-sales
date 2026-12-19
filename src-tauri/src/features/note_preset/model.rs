use serde::{Deserialize, Serialize};

/// A text to pick for the extra information on an article at the checkout.
#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct NotePreset {
    pub id: i64,
    pub text: String,
    pub active: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewNotePreset {
    pub text: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNotePreset {
    pub id: i64,
    pub text: String,
    pub active: bool,
}
