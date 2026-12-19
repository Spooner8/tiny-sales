use serde::{Deserialize, Serialize};

/// A line discount as typed at the checkout, before validation.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineDiscountDraft {
    /// "none", "percent", "amount" or "price" (the unit price typed over the article's).
    pub kind: String,
    pub input: String,
}

/// The sale discount as typed at the checkout, before validation.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleDiscountDraft {
    /// "none", "percent" or "total".
    pub kind: String,
    pub input: String,
    pub cumulative: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenSaleItem {
    pub article_id: i64,
    pub quantity: i64,
    pub discount: LineDiscountDraft,
    /// Extra information for this article as typed, e.g. "Name: Lena".
    #[serde(default)]
    pub note: String,
    /// The text picked from the presets, kept apart from `note`; the two together
    /// (separated by a space where both exist) are the extra information.
    #[serde(default)]
    pub note_preset: String,
}

/// An article of a sale prepared elsewhere (on a phone).
#[derive(Debug, Clone)]
pub struct PreparedOpenSaleItem {
    pub article_id: i64,
    pub quantity: i64,
    /// Extra information for this article; empty for none.
    pub note: String,
    /// The text picked from the presets; empty for none.
    pub note_preset: String,
}

/// A sale started at the checkout but not completed yet. Its items reserve
/// stock; nothing is booked until it is completed via `create_sale`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenSale {
    pub id: String,
    pub number: i64,
    pub label: Option<String>,
    pub discount: SaleDiscountDraft,
    pub pickup_number: String,
    pub created_at: String,
    pub updated_at: String,
    pub items: Vec<OpenSaleItem>,
}

/// Why an open sale can't be saved or completed: another till completed or
/// cancelled it. The frontend recognises it by this text (lib/openSales.ts).
pub const CLOSED_ELSEWHERE: &str = "Dieser Verkauf wurde an einer anderen Kasse abgeschlossen oder abgebrochen";

/// Full snapshot of an open sale; saving replaces the stored state.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveOpenSale {
    /// Opened just now: stored for the first time. Otherwise it must still
    /// be stored, so a till that hasn't heard yet that another one completed
    /// the sale can't bring it back.
    #[serde(default)]
    pub is_new: bool,
    pub id: String,
    pub number: i64,
    pub label: Option<String>,
    pub discount: SaleDiscountDraft,
    pub pickup_number: String,
    pub items: Vec<OpenSaleItem>,
}
