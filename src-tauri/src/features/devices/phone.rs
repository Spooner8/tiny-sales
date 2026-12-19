//! What phones may do: see the articles with price and stock, and send a
//! sale to a till, where it opens as a tab to be completed.

use std::collections::HashMap;

use sqlx::SqlitePool;
use tauri::{AppHandle, Emitter, Manager};

use crate::error::AppError;
use crate::features::article::model::Article;
use crate::features::article::service::ArticleService;
use crate::features::company_profile::service::CompanyProfileService;
use crate::features::card_terminal::model::{CardPaymentStatus, CardTerminalConfig, FoundTransaction, SumUpSoloConfig};
use crate::features::card_terminal::service::CardTerminalService;
use crate::features::note_preset::service::NotePresetService;
use crate::features::open_sale::model::{OpenSale, PreparedOpenSaleItem};
use crate::features::open_sale::service::OpenSaleService;
use crate::features::sale::model::{NewSale, NewSaleItem, PaymentMethod};
use crate::features::sale::repository::SaleRepository;
use crate::features::sale::service::SaleService;
use crate::state::AppState;

use super::hub::{hub, EVENT_OPEN_SALE};
use super::model::{
    open_sale_snapshot, DeviceEvent, PairedDevice, PhoneArticle, PhonePayCheck, PhonePayPrepared, PhonePayResult,
    PhonePayStatus, PhoneSale, PhoneSaleSent, PhoneSession, ReceivedOpenSale,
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
        tap_to_pay: tap_to_pay_access(app).is_ok(),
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

/// The lines of the sale checked: lines of the same article are added up (the
/// page sends one per article) and keep the first note; only sellable articles.
async fn validated_items(pool: &SqlitePool, input: &PhoneSale) -> Result<Vec<PreparedOpenSaleItem>, AppError> {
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
    Ok(items)
}

/// Checks the sale and opens it as a tab.
pub async fn open_phone_sale(pool: &SqlitePool, input: &PhoneSale) -> Result<OpenSale, AppError> {
    let items = validated_items(pool, input).await?;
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

// ----- Tap to Pay -----

/// One check of a payment at a time: the phone checks when it comes back and when the page is shown again,
/// and the same payment must not be booked twice.
static PAY_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Payments booked in this run that SumUp gave no reference for: a payment with a reference is found in the sales.
static BOOKED_WITHOUT_REF: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());
const KEPT_BOOKED: usize = 200;

const NOT_SET_UP: &str = "Tap to Pay ist an der Kasse noch nicht eingerichtet (Einstellungen → System → Kartenterminal: Händlercode, Schlüssel und Affiliate-Key)";

/// The SumUp access of this till, if Tap to Pay is set up.
fn tap_to_pay_access(app: &AppHandle) -> Result<(CardTerminalConfig, SumUpSoloConfig), AppError> {
    let config = crate::config::load_config(app)?.card_terminal;
    match &config {
        CardTerminalConfig::SumUpSolo(solo)
            if solo.api_key.is_some() && !solo.merchant_code.is_empty() && !solo.affiliate_key.is_empty() =>
        {
            let solo = solo.clone();
            Ok((config, solo))
        }
        _ => Err(AppError::Validation(NOT_SET_UP.into())),
    }
}

/// What the lines cost now, in Rappen: the till's prices, not the phone's.
async fn items_total(pool: &SqlitePool, items: &[PreparedOpenSaleItem]) -> Result<i64, AppError> {
    let prices: HashMap<i64, i64> =
        ArticleService::list(pool).await?.into_iter().map(|article| (article.id, article.sale_price_cents)).collect();
    items.iter().try_fold(0i64, |sum, item| {
        let price = prices.get(&item.article_id).ok_or_else(|| AppError::Validation("Ein Artikel gibt es nicht mehr".into()))?;
        Ok(sum + price * item.quantity)
    })
}

/// Says what to charge for the sale on the phone and names the payment. Nothing is opened at the till: the
/// sale stays on the phone until SumUp reports it paid, so it can still be changed or dropped.
pub async fn prepare_card_payment(app: &AppHandle, device: &PairedDevice, input: PhoneSale) -> Result<PhonePayPrepared, AppError> {
    let (_, access) = tap_to_pay_access(app)?;
    let total_cents = {
        let state = app.state::<AppState>();
        let pool = state.pool().await?;
        let items = validated_items(&pool, &input).await?;
        items_total(&pool, &items).await?
    };
    if total_cents <= 0 {
        return Err(AppError::Validation("Ein Betrag von 0 kann nicht mit der Karte bezahlt werden".into()));
    }
    let hub = hub(app);
    hub.touch(&device.id);
    hub.persist(app)?;
    hub.status_changed(app);
    Ok(PhonePayPrepared {
        title: Some(cleaned(input.label.as_deref(), MAX_LABEL_LENGTH)).filter(|label| !label.is_empty()).unwrap_or_else(|| "Verkauf vom Handy".into()),
        payment_id: uuid::Uuid::new_v4().to_string(),
        total_cents,
        affiliate_key: access.affiliate_key,
        app_id: access.app_id,
    })
}

/// Asks SumUp whether the payment happened, and books the sale if so (no receipt). What the phone reports only
/// says when to ask; SumUp's own record decides, and the amount must be what the sale costs.
pub async fn check_card_payment(app: &AppHandle, input: PhonePayCheck) -> Result<PhonePayResult, AppError> {
    let (config, _) = tap_to_pay_access(app)?;
    let terminal = CardTerminalService::open_live(&config)?;
    let _one_at_a_time = PAY_LOCK.lock().await;
    let found = terminal.find_transaction(&input.payment_id, input.tx_code.as_deref()).await?;
    let result = |status, total_cents| Ok(PhonePayResult { status, total_cents });
    let Some(found) = found else { return result(PhonePayStatus::NotFound, None) };
    match found.status {
        CardPaymentStatus::Successful => {}
        CardPaymentStatus::Pending => return result(PhonePayStatus::Pending, None),
        CardPaymentStatus::Failed | CardPaymentStatus::Cancelled => return result(PhonePayStatus::Failed, None),
    }

    let state = app.state::<AppState>();
    let pool = state.pool().await?;
    let result = book_paid_sale(&pool, &input.payment_id, &input.sale, &found, CardTerminalService::provider_id(&config)).await?;
    if result.status == PhonePayStatus::Paid {
        // Booked: stock and sales are new at every till.
        hub(app).data_changed_remotely(app);
    }
    Ok(result)
}

/// Books the sale as paid by card, as SumUp reports the payment (no receipt). A payment booked before (by
/// another check of the same phone) is not booked again.
async fn book_paid_sale(
    pool: &SqlitePool,
    payment_id: &str,
    sale: &PhoneSale,
    found: &FoundTransaction,
    provider: Option<&'static str>,
) -> Result<PhonePayResult, AppError> {
    let booked_before = match found.client_transaction_id.as_deref() {
        Some(reference) => SaleRepository::exists_with_card_payment_ref(pool, reference).await?,
        None => BOOKED_WITHOUT_REF.lock().map(|booked| booked.iter().any(|id| id == payment_id)).unwrap_or(false),
    };
    if booked_before {
        return Ok(PhonePayResult { status: PhonePayStatus::Closed, total_cents: Some(found.amount_cents) });
    }
    let items = validated_items(pool, sale).await?;
    let total_cents = items_total(pool, &items).await?;
    if found.currency != "CHF" || found.amount_cents != total_cents {
        return Err(AppError::Validation(format!(
            "SumUp hat CHF {:.2} erhalten, der Verkauf kostet aber CHF {:.2}. Bitte an der Kasse prüfen, es wurde nichts gebucht",
            found.amount_cents as f64 / 100.0,
            total_cents as f64 / 100.0
        )));
    }
    SaleService::create(
        pool,
        NewSale {
            items: items
                .iter()
                .map(|item| NewSaleItem {
                    article_id: item.article_id,
                    quantity: item.quantity,
                    discount: None,
                    note: Some([item.note_preset.trim(), item.note.trim()].iter().filter(|part| !part.is_empty()).copied().collect::<Vec<_>>().join("\n"))
                        .filter(|note| !note.is_empty()),
                })
                .collect(),
            payment_method: PaymentMethod::Card,
            cash_given_cents: None,
            pickup_number: None,
            discount: None,
            label: Some(cleaned(sale.label.as_deref(), MAX_LABEL_LENGTH)).filter(|label| !label.is_empty()),
            open_sale_id: None,
            card_payment_ref: found.client_transaction_id.clone(),
            card_provider: provider.map(String::from),
        },
    )
    .await?;
    if found.client_transaction_id.is_none() {
        if let Ok(mut booked) = BOOKED_WITHOUT_REF.lock() {
            booked.push(payment_id.to_string());
            if booked.len() > KEPT_BOOKED {
                booked.remove(0);
            }
        }
    }
    Ok(PhonePayResult { status: PhonePayStatus::Paid, total_cents: Some(total_cents) })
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

    fn paid(amount_cents: i64, reference: Option<&str>) -> FoundTransaction {
        FoundTransaction {
            status: CardPaymentStatus::Successful,
            amount_cents,
            currency: "CHF".into(),
            client_transaction_id: reference.map(Into::into),
        }
    }

    #[test]
    fn a_paid_phone_sale_is_booked_once_as_card_and_a_wrong_amount_books_nothing() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let pool = pool().await;
            let cart = sale(&[(1, 2), (1, 1)]);
            assert_eq!(items_total(&pool, &validated_items(&pool, &cart).await.unwrap()).await.unwrap(), 4500);

            // SumUp took another amount: nothing is booked.
            let err = book_paid_sale(&pool, "pay-1", &cart, &paid(4000, Some("t-1")), Some("sumUpSolo")).await.unwrap_err().to_string();
            assert!(err.contains("40.00") && err.contains("45.00"), "{err}");
            assert!(SaleService::list(&pool, "0000-01-01", "9999-12-31").await.unwrap().is_empty());

            let result = book_paid_sale(&pool, "pay-1", &cart, &paid(4500, Some("t-1")), Some("sumUpSolo")).await.unwrap();
            assert_eq!((result.status, result.total_cents), (PhonePayStatus::Paid, Some(4500)));

            let booked = SaleService::list(&pool, "0000-01-01", "9999-12-31").await.unwrap();
            assert_eq!(booked.len(), 1);
            let sale = SaleService::get(&pool, booked[0].sale_id).await.unwrap();
            assert_eq!(sale.sale.total_cents, 4500);
            assert_eq!(sale.sale.payment_method, PaymentMethod::Card);
            assert_eq!(sale.sale.card_payment_ref.as_deref(), Some("t-1"));
            assert_eq!(sale.sale.card_provider.as_deref(), Some("sumUpSolo"));
            assert_eq!(sale.sale.label.as_deref(), Some("Meier"));

            // Asked again (the page checks when it comes back and when it is shown again): never booked twice.
            let again = book_paid_sale(&pool, "pay-1", &cart, &paid(4500, Some("t-1")), Some("sumUpSolo")).await.unwrap();
            assert_eq!(again.status, PhonePayStatus::Closed);
            assert_eq!(SaleService::list(&pool, "0000-01-01", "9999-12-31").await.unwrap().len(), 1);

            // Without a reference from SumUp, the payment's own name stops a second booking.
            book_paid_sale(&pool, "pay-2", &cart, &paid(4500, None), None).await.unwrap();
            let twice = book_paid_sale(&pool, "pay-2", &cart, &paid(4500, None), None).await.unwrap();
            assert_eq!(twice.status, PhonePayStatus::Closed);
            assert_eq!(SaleService::list(&pool, "0000-01-01", "9999-12-31").await.unwrap().len(), 2);
        });
    }
}
