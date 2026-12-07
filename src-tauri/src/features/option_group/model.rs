use serde::{Deserialize, Serialize};

/// One value of an option group, e.g. M of Grösse.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionValue {
    pub id: i64,
    pub value: String,
    /// How many articles use it; a used value can't be removed.
    pub article_count: i64,
}

/// Shown as "Variantengruppe" in the app, e.g. Grösse with S, M, L, XL. Not
/// to be confused with an article's variant group, the variants of one
/// product (`article_variant_group`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionGroup {
    pub id: i64,
    pub name: String,
    pub active: bool,
    /// In their order, e.g. S before M.
    pub values: Vec<OptionValue>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewOptionGroup {
    pub name: String,
    pub values: Vec<String>,
}

/// A value as edited: with the id of an existing value (possibly renamed),
/// without one for a new value.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionValueInput {
    pub id: Option<i64>,
    pub value: String,
}

/// The values in their new order; an existing value left out is removed.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateOptionGroup {
    pub id: i64,
    pub name: String,
    pub active: bool,
    pub values: Vec<OptionValueInput>,
}
