//! What phones may do: see the articles with price and stock, and send a
//! sale to a till, where it opens as a tab to be completed.

use std::collections::HashMap;

use sqlx::SqlitePool;
use tauri::{AppHandle, Emitter, Manager};

use crate::error::AppError;
use crate::features::article::model::Article;
use crate::features::article::service::ArticleService;
use crate::features::company_profile::service::CompanyProfileService;
use crate::features::note_preset::service::NotePresetService;
use crate::features::open_sale::model::{OpenSale, PreparedOpenSaleItem};
use crate::features::open_sale::service::OpenSaleService;
use crate::state::AppState;

use super::hub::{hub, EVENT_OPEN_SALE};
use super::model::{
    open_sale_snapshot, DeviceEvent, PairedDevice, PhoneArticle, PhoneSale, PhoneSaleSent, PhoneSession,
    ReceivedOpenSale,
};

const MAX_QUANTITY: i64 = 9999;
const MAX_LABEL_LENGTH: usize = 60;
const MAX_NOTE_LENGTH: usize = 200;
/// As the longest text a preset can have.
const MAX_PRESET_LENGTH: usize = 100;

/// Trimmed and cut to the length the phone page allows.
fn cleaned(text: Option<&str>, max_length: usize) -> String {
    text.unwrap_or_default().trim().chars().take(max_length).collect()
}

pub async fn session(app: &AppHandle, device: &PairedDevice) -> Result<PhoneSession, AppError> {
    let state = app.state::<AppState>();
    let pool = state.pool().await?;
    let shop_name = CompanyProfileService::get(&*pool).await?.name;
    let note_presets = NotePresetService::list(&pool)
        .await?
        .into_iter()
        .filter(|preset| preset.active)
        .map(|preset| preset.text)
        .collect();
    Ok(PhoneSession {
        device_name: device.name.clone(),
        shop_name: if shop_name.trim().is_empty() { "Tiny Sales".into() } else { shop_name },
        expires_at: device.expires_at().unwrap_or_default(),
        note_presets,
    })
}

pub async fn articles(app: &AppHandle) -> Result<Vec<PhoneArticle>, AppError> {
    let state = app.state::<AppState>();
    sellable_articles(&*state.pool().await?).await
}

/// As at the checkout: active articles except a product's base article,
/// which is only sold through an order.
fn is_sellable(article: &Article) -> bool {
    article.active && !(article.variant_group_id.is_some() && article.options.is_empty())
}

pub async fn sellable_articles(pool: &SqlitePool) -> Result<Vec<PhoneArticle>, AppError> {
    let reserved = OpenSaleService::reserved_quantities(pool).await?;
    Ok(ArticleService::list(pool)
        .await?
        .into_iter()
        .filter(is_sellable)
        .map(|article| PhoneArticle {
            reserved: reserved.get(&article.id).copied().unwrap_or(0),
            id: article.id,
            code: article.code,
            name: article.name,
            internal_number: article.internal_number,
            total_price_cents: article.total_price_cents,
            discount_percent: article.discount_percent,
            sale_price_cents: article.sale_price_cents,
            stock: article.stock,
        })
        .collect())
}

/// Checks the sale and opens it as a tab; lines of the same article are added
/// up (the page sends one per article) and keep the first note.
pub async fn open_phone_sale(pool: &SqlitePool, input: &PhoneSale) -> Result<OpenSale, AppError> {
    let mut items: Vec<PreparedOpenSaleItem> = Vec::new();
    for item in &input.items {
        if item.quantity <= 0 || item.quantity > MAX_QUANTITY {
            return Err(AppError::Validation(format!("Menge muss zwischen 1 und {MAX_QUANTITY} liegen")));
        }
        let note = cleaned(item.note.as_deref(), MAX_NOTE_LENGTH);
        let note_preset = cleaned(item.note_preset.as_deref(), MAX_PRESET_LENGTH);
        match items.iter_mut().find(|known| known.article_id == item.article_id) {
            Some(known) => {
                known.quantity = (known.quantity + item.quantity).min(MAX_QUANTITY);
                if known.note.is_empty() && known.note_preset.is_empty() {
                    known.note = note;
                    known.note_preset = note_preset;
                }
            }
            None => items.push(PreparedOpenSaleItem { article_id: item.article_id, quantity: item.quantity, note, note_preset }),
        }
    }
    if items.is_empty() {
        return Err(AppError::Validation("Der Verkauf enthält keine Artikel".into()));
    }
    let articles: HashMap<i64, Article> =
        ArticleService::list(pool).await?.into_iter().map(|article| (article.id, article)).collect();
    for item in &items {
        match articles.get(&item.article_id) {
            Some(article) if is_sellable(article) => {}
            Some(article) => {
                return Err(AppError::Validation(format!("«{}» kann an der Kasse nicht verkauft werden", article.name)));
            }
            None => return Err(AppError::Validation("Ein Artikel gibt es nicht mehr".into())),
        }
    }
    let label = Some(cleaned(input.label.as_deref(), MAX_LABEL_LENGTH)).filter(|label| !label.is_empty());
    OpenSaleService::open_prepared(pool, label, items).await
}

/// Opens the sale as a tab at every till, each with a notice: whoever is
/// free completes it (only once, see `CLOSED_ELSEWHERE`).
pub async fn send_sale(app: &AppHandle, device: &PairedDevice, input: PhoneSale) -> Result<PhoneSaleSent, AppError> {
    let sale = {
        let state = app.state::<AppState>();
        let pool = state.pool().await?;
        open_phone_sale(&pool, &input).await?
    };

    let hub = hub(app);
    // Sending is what keeps a phone connected.
    hub.touch(&device.id);
    hub.persist(app)?;
    hub.status_changed(app);

    let snapshot = open_sale_snapshot(&sale);
    let _ = app.emit(EVENT_OPEN_SALE, ReceivedOpenSale { from: device.name.clone(), sale: snapshot.clone() });
    hub.record(DeviceEvent::OpenSale { from: device.name.clone(), sale: snapshot });
    Ok(PhoneSaleSent {
        title: sale.label.clone().unwrap_or_else(|| format!("Verkauf {}", sale.number)),
    })
}

#[cfg(test)]
mod tests {
    use sqlx::sqlite::SqlitePoolOptions;

    use super::*;
    use crate::features::devices::model::PhoneSaleItem;

    async fn pool() -> SqlitePool {
        let pool = SqlitePoolOptions::new().max_connections(1).connect("sqlite::memory:").await.unwrap();
        sqlx::migrate!("./migrations").run(&pool).await.unwrap();
        sqlx::raw_sql(
            "INSERT INTO product_group (id, name) VALUES (1, 'Gruppe');
             INSERT INTO product_subgroup (id, name, product_group_id) VALUES (1, 'Untergruppe', 1);
             INSERT INTO article (id, code, name, product_group_id, product_subgroup_id, price_cents, stock, active, discontinued, discount_percent)
                VALUES (1, 'A1', 'Tasse', 1, 1, 1500, 5, 1, 0, 0),
                       (2, 'A2', 'Alt', 1, 1, 900, 1, 0, 0, 0);",
        )
        .execute(&pool)
        .await
        .unwrap();
        pool
    }

    fn sale(items: &[(i64, i64)]) -> PhoneSale {
        PhoneSale {
            label: Some("  Meier ".into()),
            items: items
                .iter()
                .map(|&(article_id, quantity)| PhoneSaleItem { article_id, quantity, note: None, note_preset: None })
                .collect(),
        }
    }

    #[test]
    fn a_phone_sale_opens_as_a_tab_and_reserves_stock() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let pool = pool().await;
            let articles = sellable_articles(&pool).await.unwrap();
            assert_eq!(articles.iter().map(|a| a.code.as_str()).collect::<Vec<_>>(), vec!["A1"]);
            assert_eq!(articles[0].reserved, 0);

            let opened = open_phone_sale(&pool, &sale(&[(1, 2), (1, 1)])).await.unwrap();
            assert_eq!((opened.number, opened.label.as_deref()), (1, Some("Meier")));
            assert_eq!(opened.items.len(), 1);
            assert_eq!(opened.items[0].quantity, 3);
            assert_eq!(sellable_articles(&pool).await.unwrap()[0].reserved, 3);

            // The next one takes the next free tab number.
            assert_eq!(open_phone_sale(&pool, &sale(&[(1, 1)])).await.unwrap().number, 2);
        });
    }

    #[test]
    fn a_phone_sale_brings_its_notes() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let pool = pool().await;
            // As the page sends it.
            let input: PhoneSale = serde_json::from_str(
                r#"{"label":null,"items":[{"articleId":1,"quantity":1,"note":"  Lena ","notePreset":" Name: "}]}"#,
            )
            .unwrap();
            let item = open_phone_sale(&pool, &input).await.unwrap().items.remove(0);
            assert_eq!((item.note_preset.as_str(), item.note.as_str()), ("Name:", "Lena"));

            // A page loaded before the update doesn't know notes.
            let input: PhoneSale =
                serde_json::from_str(r#"{"label":null,"items":[{"articleId":1,"quantity":1}]}"#).unwrap();
            assert_eq!(open_phone_sale(&pool, &input).await.unwrap().items[0].note, "");
        });
    }

    #[test]
    fn a_phone_sale_needs_sellable_articles() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let pool = pool().await;
            assert!(open_phone_sale(&pool, &sale(&[])).await.is_err());
            assert!(open_phone_sale(&pool, &sale(&[(1, 0)])).await.is_err());
            assert!(open_phone_sale(&pool, &sale(&[(2, 1)])).await.is_err());
            assert!(open_phone_sale(&pool, &sale(&[(99, 1)])).await.is_err());
            assert!(OpenSaleService::list(&pool).await.unwrap().is_empty());
        });
    }
}
