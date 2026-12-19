use std::collections::{HashMap, HashSet};

use sqlx::SqlitePool;

use crate::error::AppError;

use super::model::{LineDiscountDraft, OpenSale, OpenSaleItem, PreparedOpenSaleItem, SaleDiscountDraft, SaveOpenSale};
use super::repository::OpenSaleRepository;

// "price" (a new unit price) may still be stored in sales opened before
// line discounts became amounts off; the checkout converts it.
const LINE_DISCOUNT_KINDS: [&str; 4] = ["none", "percent", "amount", "price"];
const SALE_DISCOUNT_KINDS: [&str; 3] = ["none", "percent", "total"];

/// Open (not yet completed) sales. Only their shape is validated here: the
/// discounts are drafts and get validated when the sale is completed.
pub struct OpenSaleService;

impl OpenSaleService {
    pub async fn list(pool: &SqlitePool) -> Result<Vec<OpenSale>, AppError> {
        OpenSaleRepository::list(pool).await
    }

    pub async fn save(pool: &SqlitePool, input: SaveOpenSale) -> Result<(), AppError> {
        if input.id.trim().is_empty() {
            return Err(AppError::Validation("Offener Verkauf ohne ID".into()));
        }
        if !SALE_DISCOUNT_KINDS.contains(&input.discount.kind.as_str()) {
            return Err(AppError::Validation(format!("Unbekannte Rabattart: {}", input.discount.kind)));
        }
        let mut seen = HashSet::new();
        for item in &input.items {
            if item.quantity <= 0 {
                return Err(AppError::Validation("Menge muss grösser als 0 sein".into()));
            }
            if !seen.insert(item.article_id) {
                return Err(AppError::Validation(format!(
                    "Artikel {} ist doppelt im Warenkorb",
                    item.article_id
                )));
            }
            if !LINE_DISCOUNT_KINDS.contains(&item.discount.kind.as_str()) {
                return Err(AppError::Validation(format!("Unbekannte Rabattart: {}", item.discount.kind)));
            }
        }
        let label = input
            .label
            .as_deref()
            .map(str::trim)
            .filter(|label| !label.is_empty())
            .map(String::from);
        OpenSaleRepository::save(pool, &SaveOpenSale { label, ..input }).await
    }

    pub async fn delete(pool: &SqlitePool, id: &str) -> Result<(), AppError> {
        OpenSaleRepository::delete(pool, id).await
    }

    /// The open sale as stored, if it still is.
    pub async fn get(pool: &SqlitePool, id: &str) -> Result<Option<OpenSale>, AppError> {
        Ok(Self::list(pool).await?.into_iter().find(|sale| sale.id == id))
    }

    /// Quantity per article held by all open sales.
    pub async fn reserved_quantities(pool: &SqlitePool) -> Result<HashMap<i64, i64>, AppError> {
        OpenSaleRepository::reserved_quantities(pool).await
    }

    /// Opens a sale prepared elsewhere (on a phone) as a new tab, with the
    /// smallest tab number not taken.
    pub async fn open_prepared(
        pool: &SqlitePool,
        label: Option<String>,
        items: Vec<PreparedOpenSaleItem>,
    ) -> Result<OpenSale, AppError> {
        let used: HashSet<i64> = Self::list(pool).await?.into_iter().map(|sale| sale.number).collect();
        let number = (1..).find(|n| !used.contains(n)).unwrap_or(1);
        let id = uuid::Uuid::new_v4().to_string();
        let none = || LineDiscountDraft { kind: "none".into(), input: String::new() };
        Self::save(
            pool,
            SaveOpenSale {
                is_new: true,
                id: id.clone(),
                number,
                label,
                discount: SaleDiscountDraft { kind: "none".into(), input: String::new(), cumulative: false },
                pickup_number: String::new(),
                items: items
                    .into_iter()
                    .map(|PreparedOpenSaleItem { article_id, quantity, note, note_preset }| OpenSaleItem {
                        article_id,
                        quantity,
                        discount: none(),
                        note,
                        note_preset,
                    })
                    .collect(),
            },
        )
        .await?;
        Self::list(pool)
            .await?
            .into_iter()
            .find(|sale| sale.id == id)
            .ok_or_else(|| AppError::NotFound("Offener Verkauf".into()))
    }
}
