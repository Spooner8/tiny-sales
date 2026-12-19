use std::collections::HashMap;

use sqlx::{FromRow, Sqlite, SqlitePool, Transaction};

use crate::error::AppError;

use super::model::{LineDiscountDraft, OpenSale, OpenSaleItem, SaleDiscountDraft, SaveOpenSale, CLOSED_ELSEWHERE};

#[derive(FromRow)]
struct OpenSaleRow {
    id: String,
    number: i64,
    label: Option<String>,
    discount_kind: String,
    discount_input: String,
    discount_cumulative: bool,
    pickup_number: String,
    created_at: String,
    updated_at: String,
}

#[derive(FromRow)]
struct OpenSaleItemRow {
    open_sale_id: String,
    article_id: i64,
    quantity: i64,
    discount_kind: String,
    discount_input: String,
    note: String,
    note_preset: String,
}

pub struct OpenSaleRepository;

impl OpenSaleRepository {
    pub async fn list(pool: &SqlitePool) -> Result<Vec<OpenSale>, AppError> {
        let rows = sqlx::query_as::<_, OpenSaleRow>(
            "SELECT id, number, label, discount_kind, discount_input, discount_cumulative, pickup_number, created_at, updated_at
             FROM open_sale ORDER BY number, created_at",
        )
        .fetch_all(pool)
        .await?;

        let item_rows = sqlx::query_as::<_, OpenSaleItemRow>(
            "SELECT open_sale_id, article_id, quantity, discount_kind, discount_input, note, note_preset
             FROM open_sale_item ORDER BY open_sale_id, position",
        )
        .fetch_all(pool)
        .await?;

        let mut items_by_sale: HashMap<String, Vec<OpenSaleItem>> = HashMap::new();
        for row in item_rows {
            items_by_sale.entry(row.open_sale_id).or_default().push(OpenSaleItem {
                article_id: row.article_id,
                quantity: row.quantity,
                discount: LineDiscountDraft { kind: row.discount_kind, input: row.discount_input },
                note: row.note,
                note_preset: row.note_preset,
            });
        }

        Ok(rows
            .into_iter()
            .map(|row| OpenSale {
                items: items_by_sale.remove(&row.id).unwrap_or_default(),
                id: row.id,
                number: row.number,
                label: row.label,
                discount: SaleDiscountDraft {
                    kind: row.discount_kind,
                    input: row.discount_input,
                    cumulative: row.discount_cumulative,
                },
                pickup_number: row.pickup_number,
                created_at: row.created_at,
                updated_at: row.updated_at,
            })
            .collect())
    }

    /// Quantity per article held by all open sales.
    pub async fn reserved_quantities(pool: &SqlitePool) -> Result<HashMap<i64, i64>, AppError> {
        let rows = sqlx::query_as::<_, (i64, i64)>(
            "SELECT article_id, SUM(quantity) FROM open_sale_item GROUP BY article_id",
        )
        .fetch_all(pool)
        .await?;
        Ok(rows.into_iter().collect())
    }

    /// Inserts a new open sale, or replaces the stored state and items of
    /// one that is still stored; one completed or cancelled meanwhile is not
    /// brought back.
    pub async fn save(pool: &SqlitePool, input: &SaveOpenSale) -> Result<(), AppError> {
        let mut tx = pool.begin().await?;

        let sql = if input.is_new {
            "INSERT INTO open_sale (id, number, label, discount_kind, discount_input, discount_cumulative, pickup_number)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
                number = excluded.number,
                label = excluded.label,
                discount_kind = excluded.discount_kind,
                discount_input = excluded.discount_input,
                discount_cumulative = excluded.discount_cumulative,
                pickup_number = excluded.pickup_number,
                updated_at = CURRENT_TIMESTAMP"
        } else {
            "UPDATE open_sale SET number = ?2, label = ?3, discount_kind = ?4, discount_input = ?5,
                discount_cumulative = ?6, pickup_number = ?7, updated_at = CURRENT_TIMESTAMP
             WHERE id = ?1"
        };
        let stored = sqlx::query(sql)
            .bind(&input.id)
            .bind(input.number)
            .bind(&input.label)
            .bind(&input.discount.kind)
            .bind(&input.discount.input)
            .bind(input.discount.cumulative)
            .bind(&input.pickup_number)
            .execute(&mut *tx)
            .await?
            .rows_affected();
        if stored == 0 {
            return Err(AppError::Conflict(CLOSED_ELSEWHERE.into()));
        }

        sqlx::query("DELETE FROM open_sale_item WHERE open_sale_id = ?")
            .bind(&input.id)
            .execute(&mut *tx)
            .await?;

        for (position, item) in input.items.iter().enumerate() {
            sqlx::query(
                "INSERT INTO open_sale_item (open_sale_id, article_id, position, quantity, discount_kind, discount_input, note, note_preset)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&input.id)
            .bind(item.article_id)
            .bind(position as i64)
            .bind(item.quantity)
            .bind(&item.discount.kind)
            .bind(&item.discount.input)
            .bind(&item.note)
            .bind(&item.note_preset)
            .execute(&mut *tx)
            .await?;
        }

        tx.commit().await?;
        Ok(())
    }

    pub async fn delete(pool: &SqlitePool, id: &str) -> Result<(), AppError> {
        let mut tx = pool.begin().await?;
        // Gone already (cancelled at another till as well): nothing to do.
        Self::delete_in(&mut tx, id).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Deletes the open sale inside a running transaction, e.g. together with
    /// completing it; false if it was gone already.
    pub async fn delete_in(tx: &mut Transaction<'_, Sqlite>, id: &str) -> Result<bool, AppError> {
        sqlx::query("DELETE FROM open_sale_item WHERE open_sale_id = ?")
            .bind(id)
            .execute(&mut **tx)
            .await?;
        let deleted = sqlx::query("DELETE FROM open_sale WHERE id = ?")
            .bind(id)
            .execute(&mut **tx)
            .await?
            .rows_affected();
        Ok(deleted > 0)
    }
}

#[cfg(test)]
mod tests {
    use sqlx::sqlite::SqlitePoolOptions;

    use super::*;
    use crate::features::sale::model::{NewSale, NewSaleItem, PaymentMethod};
    use crate::features::sale::service::SaleService;

    async fn pool_with_article(stock: i64) -> (SqlitePool, i64) {
        let pool = SqlitePoolOptions::new().max_connections(1).connect("sqlite::memory:").await.unwrap();
        sqlx::migrate!("./migrations").run(&pool).await.unwrap();
        let group_id = sqlx::query("INSERT INTO product_group (name) VALUES ('Group')")
            .execute(&pool)
            .await
            .unwrap()
            .last_insert_rowid();
        let subgroup_id = sqlx::query("INSERT INTO product_subgroup (name, product_group_id) VALUES ('Subgroup', ?)")
            .bind(group_id)
            .execute(&pool)
            .await
            .unwrap()
            .last_insert_rowid();
        let article_id = sqlx::query(
            "INSERT INTO article (code, name, product_group_id, product_subgroup_id, price_cents, stock, active, discontinued, discount_percent)
             VALUES ('T1', 'Test', ?, ?, 1000, ?, 1, 0, 0)",
        )
        .bind(group_id)
        .bind(subgroup_id)
        .bind(stock)
        .execute(&pool)
        .await
        .unwrap()
        .last_insert_rowid();
        (pool, article_id)
    }

    fn open_sale(id: &str, article_id: i64, quantity: i64) -> SaveOpenSale {
        SaveOpenSale {
            is_new: true,
            id: id.into(),
            number: 1,
            label: Some("Customer".into()),
            discount: SaleDiscountDraft { kind: "percent".into(), input: "10".into(), cumulative: false },
            pickup_number: String::new(),
            items: vec![OpenSaleItem {
                article_id,
                quantity,
                discount: LineDiscountDraft { kind: "none".into(), input: String::new() },
                note: " Name: Lena ".into(),
                note_preset: "Schrift:".into(),
            }],
        }
    }

    async fn stock(pool: &SqlitePool, article_id: i64) -> i64 {
        sqlx::query_scalar("SELECT stock FROM article WHERE id = ?").bind(article_id).fetch_one(pool).await.unwrap()
    }

    #[test]
    fn open_sale_reserves_without_booking_until_completed() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let (pool, article_id) = pool_with_article(5).await;

            OpenSaleRepository::save(&pool, &open_sale("a", article_id, 1)).await.unwrap();
            // Saving again replaces the items instead of adding to them.
            OpenSaleRepository::save(&pool, &open_sale("a", article_id, 2)).await.unwrap();
            let sales = OpenSaleRepository::list(&pool).await.unwrap();
            assert_eq!(sales.len(), 1);
            assert_eq!(sales[0].items.len(), 1);
            assert_eq!(sales[0].items[0].quantity, 2);
            assert_eq!(sales[0].discount.input, "10");
            assert_eq!(stock(&pool, article_id).await, 5);

            let note = sales[0].items[0].note.clone();
            assert_eq!(note, " Name: Lena ", "kept as typed");
            assert_eq!(sales[0].items[0].note_preset, "Schrift:");

            let sold = SaleService::create(
                &pool,
                NewSale {
                    items: vec![NewSaleItem { article_id, quantity: 2, discount: None, note: Some(note) }],
                    label: Some(" Customer ".into()),
                    payment_method: PaymentMethod::Card,
                    cash_given_cents: None,
                    pickup_number: None,
                    discount: None,
                    open_sale_id: Some("a".into()),
                    card_payment_ref: Some(" t-1 ".into()),
                    card_provider: Some(" sumUpSolo ".into()),
                },
            )
            .await
            .unwrap();

            assert_eq!(sold.items[0].note.as_deref(), Some("Name: Lena"));
            assert_eq!(sold.sale.label.as_deref(), Some("Customer"));
            assert_eq!(sold.sale.card_payment_ref.as_deref(), Some("t-1"), "kept with the sale for refunds");
            assert_eq!(sold.sale.card_provider.as_deref(), Some("sumUpSolo"));
            assert!(OpenSaleRepository::list(&pool).await.unwrap().is_empty());
            assert_eq!(stock(&pool, article_id).await, 3);
        });
    }

    fn complete(open_sale_id: &str, article_id: i64) -> NewSale {
        NewSale {
            items: vec![NewSaleItem { article_id, quantity: 1, discount: None, note: Some("  ".into()) }],
            label: None,
            payment_method: PaymentMethod::Cash,
            cash_given_cents: Some(1000),
            pickup_number: None,
            discount: None,
            open_sale_id: Some(open_sale_id.into()),
            card_payment_ref: None,
            card_provider: None,
        }
    }

    #[test]
    fn an_open_sale_is_completed_once_and_not_brought_back() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let (pool, article_id) = pool_with_article(5).await;
            OpenSaleRepository::save(&pool, &open_sale("a", article_id, 1)).await.unwrap();

            SaleService::create(&pool, complete("a", article_id)).await.unwrap();
            // The second till pressing too: refused, nothing booked twice.
            let err = SaleService::create(&pool, complete("a", article_id)).await.unwrap_err();
            assert_eq!(err.to_string(), CLOSED_ELSEWHERE);
            let sales: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sale").fetch_one(&pool).await.unwrap();
            assert_eq!(sales, 1);
            assert_eq!(stock(&pool, article_id).await, 4);

            // A till that hasn't heard yet saves its old tab: it stays gone.
            let late = SaveOpenSale { is_new: false, ..open_sale("a", article_id, 2) };
            assert_eq!(OpenSaleRepository::save(&pool, &late).await.unwrap_err().to_string(), CLOSED_ELSEWHERE);
            assert!(OpenSaleRepository::list(&pool).await.unwrap().is_empty());
        });
    }

    #[test]
    fn deleting_an_open_sale_books_nothing() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let (pool, article_id) = pool_with_article(5).await;
            OpenSaleRepository::save(&pool, &open_sale("a", article_id, 3)).await.unwrap();
            OpenSaleRepository::delete(&pool, "a").await.unwrap();
            assert!(OpenSaleRepository::list(&pool).await.unwrap().is_empty());
            let items: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM open_sale_item").fetch_one(&pool).await.unwrap();
            assert_eq!(items, 0);
            assert_eq!(stock(&pool, article_id).await, 5);
        });
    }
}
