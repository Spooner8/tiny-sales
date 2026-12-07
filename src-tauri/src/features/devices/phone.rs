//! What phones may do: see the articles with price and stock, and send a
//! sale to a till, where it opens as a tab to be completed.

use std::collections::HashMap;

use sqlx::SqlitePool;
use tauri::{AppHandle, Emitter, Manager};

use crate::error::AppError;
use crate::features::article::model::Article;
use crate::features::article::service::ArticleService;
use crate::features::company_profile::service::CompanyProfileService;
use crate::features::open_sale::model::OpenSale;
use crate::features::open_sale::service::OpenSaleService;
use crate::state::AppState;

use super::hub::{hub, EVENT_OPEN_SALE, EVENT_OPEN_SALE_CHANGED};
use super::model::{
    open_sale_snapshot, DeviceEvent, DeviceKind, PairedDevice, PhoneArticle, PhoneSale, PhoneSaleSent, PhoneSession,
    ReceivedOpenSale, Till, MAIN_TILL_ID,
};
use super::sharing::computer_name;

const MAX_QUANTITY: i64 = 9999;
const MAX_LABEL_LENGTH: usize = 60;

/// The main till and the computers connected to it, where a phone can send a sale.
fn tills(app: &AppHandle) -> Vec<Till> {
    let mut tills = vec![Till { id: MAIN_TILL_ID.into(), name: computer_name() }];
    tills.extend(
        hub(app)
            .devices()
            .into_iter()
            .filter(|device| device.kind == DeviceKind::Computer)
            .map(|device| Till { id: device.id, name: device.name }),
    );
    tills
}

pub async fn session(app: &AppHandle, device: &PairedDevice) -> Result<PhoneSession, AppError> {
    let state = app.state::<AppState>();
    let shop_name = CompanyProfileService::get(&*state.pool().await?).await?.name;
    Ok(PhoneSession {
        device_name: device.name.clone(),
        shop_name: if shop_name.trim().is_empty() { "Tiny Sales".into() } else { shop_name },
        tills: tills(app),
        expires_at: device.expires_at().unwrap_or_default(),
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

/// Checks the sale and opens it as a tab; lines of the same article are added up.
pub async fn open_phone_sale(pool: &SqlitePool, input: &PhoneSale) -> Result<OpenSale, AppError> {
    let mut quantities: Vec<(i64, i64)> = Vec::new();
    for item in &input.items {
        if item.quantity <= 0 || item.quantity > MAX_QUANTITY {
            return Err(AppError::Validation(format!("Menge muss zwischen 1 und {MAX_QUANTITY} liegen")));
        }
        match quantities.iter_mut().find(|(article_id, _)| *article_id == item.article_id) {
            Some((_, quantity)) => *quantity = (*quantity + item.quantity).min(MAX_QUANTITY),
            None => quantities.push((item.article_id, item.quantity)),
        }
    }
    if quantities.is_empty() {
        return Err(AppError::Validation("Der Verkauf enthält keine Artikel".into()));
    }
    let articles: HashMap<i64, Article> =
        ArticleService::list(pool).await?.into_iter().map(|article| (article.id, article)).collect();
    for (article_id, _) in &quantities {
        match articles.get(article_id) {
            Some(article) if is_sellable(article) => {}
            Some(article) => {
                return Err(AppError::Validation(format!("«{}» kann an der Kasse nicht verkauft werden", article.name)));
            }
            None => return Err(AppError::Validation("Ein Artikel gibt es nicht mehr".into())),
        }
    }
    let label = input
        .label
        .as_deref()
        .map(|label| label.trim().chars().take(MAX_LABEL_LENGTH).collect::<String>())
        .filter(|label| !label.is_empty());
    OpenSaleService::open_prepared(pool, label, &quantities).await
}

pub async fn send_sale(app: &AppHandle, device: &PairedDevice, input: PhoneSale) -> Result<PhoneSaleSent, AppError> {
    let till_id = input.till_id.clone().filter(|id| !id.is_empty()).unwrap_or_else(|| MAIN_TILL_ID.into());
    let till = tills(app)
        .into_iter()
        .find(|till| till.id == till_id)
        .ok_or_else(|| AppError::Validation("Diese Kasse ist nicht mehr verbunden. Bitte eine andere wählen.".into()))?;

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

    // The chosen till gets a notice; every till shows the tab.
    let snapshot = open_sale_snapshot(&sale);
    if till.id == MAIN_TILL_ID {
        let _ = app.emit(EVENT_OPEN_SALE, ReceivedOpenSale { from: device.name.clone(), sale: snapshot.clone() });
    } else {
        let _ = app.emit(EVENT_OPEN_SALE_CHANGED, snapshot.clone());
    }
    hub.record(DeviceEvent::OpenSale { till_id: till.id.clone(), from: device.name.clone(), sale: snapshot });
    Ok(PhoneSaleSent {
        till_name: till.name,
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
            items: items.iter().map(|&(article_id, quantity)| PhoneSaleItem { article_id, quantity }).collect(),
            till_id: None,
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
