use sqlx::{Sqlite, SqlitePool, Transaction};

use crate::error::AppError;

use super::model::{Invoice, InvoiceOverviewRecord, InvoiceReminder};

const SELECT_OVERVIEW: &str = "
    SELECT invoice.id as id, invoice.sale_id as sale_id, customer_order.id as order_id,
           TRIM(customer.first_name || ' ' || customer.last_name) as customer_name, customer.company as customer_company,
           customer_order.status as order_status, invoice.created_at as created_at, invoice.due_date as due_date,
           invoice.paid_on as paid_on, sale.total_cents as total_cents,
           (SELECT COALESCE(SUM(total_refund_cents), 0) FROM sale_return WHERE sale_return.sale_id = invoice.sale_id) as refunded_cents,
           (SELECT COALESCE(SUM(fee_cents), 0) FROM invoice_reminder WHERE invoice_reminder.invoice_id = invoice.id) as fees_cents,
           (SELECT COALESCE(MAX(level), 0) FROM invoice_reminder WHERE invoice_reminder.invoice_id = invoice.id) as reminder_level,
           (SELECT due_date FROM invoice_reminder WHERE invoice_reminder.invoice_id = invoice.id
            ORDER BY level DESC LIMIT 1) as reminder_due_date,
           invoice.cancelled_at as cancelled_at
    FROM invoice
    JOIN sale ON sale.id = invoice.sale_id
    JOIN customer_order ON customer_order.id = invoice.customer_order_id
    -- A withdrawn invoice keeps the customer it went to on its sale.
    JOIN customer ON customer.id = COALESCE(sale.customer_id, customer_order.customer_id)";

const SELECT_REMINDER: &str = "
    SELECT id, invoice_id, level, created_at, due_date, fee_cents, amount_cents, pdf IS NOT NULL as has_pdf
    FROM invoice_reminder";

pub struct InvoiceRepository;

impl InvoiceRepository {
    /// Creates the invoice for a sale, due `payment_days` from today.
    pub async fn create_in(
        tx: &mut Transaction<'_, Sqlite>,
        sale_id: i64,
        order_id: i64,
        payment_days: i64,
    ) -> Result<i64, AppError> {
        let id = sqlx::query(
            "INSERT INTO invoice (sale_id, customer_order_id, due_date) VALUES (?, ?, date('now', 'localtime', ?))",
        )
            .bind(sale_id)
            .bind(order_id)
            .bind(format!("+{payment_days} days"))
            .execute(&mut **tx)
            .await?
            .last_insert_rowid();
        Ok(id)
    }

    pub async fn find(pool: &SqlitePool, id: i64) -> Result<Option<Invoice>, AppError> {
        let invoice = sqlx::query_as::<_, Invoice>(
            "SELECT id, sale_id, created_at, due_date, paid_on, pdf IS NOT NULL as has_pdf, cancelled_at
             FROM invoice WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(pool)
        .await?;
        Ok(invoice)
    }

    /// All invoices, newest first.
    pub async fn list_overview(pool: &SqlitePool) -> Result<Vec<InvoiceOverviewRecord>, AppError> {
        let rows = sqlx::query_as::<_, InvoiceOverviewRecord>(&format!("{SELECT_OVERVIEW} ORDER BY invoice.id DESC"))
            .fetch_all(pool)
            .await?;
        Ok(rows)
    }

    pub async fn find_overview(pool: &SqlitePool, id: i64) -> Result<Option<InvoiceOverviewRecord>, AppError> {
        let row = sqlx::query_as::<_, InvoiceOverviewRecord>(&format!("{SELECT_OVERVIEW} WHERE invoice.id = ?"))
            .bind(id)
            .fetch_optional(pool)
            .await?;
        Ok(row)
    }

    /// Today in the shop's time zone, as dates are stored ("YYYY-MM-DD").
    pub async fn today(pool: &SqlitePool) -> Result<String, AppError> {
        let today: String = sqlx::query_scalar("SELECT date('now', 'localtime')").fetch_one(pool).await?;
        Ok(today)
    }

    /// Creates the reminder, due `payment_days` from today. An invoice has
    /// each level only once, also when two computers remind at the same time.
    pub async fn create_reminder(
        pool: &SqlitePool,
        invoice_id: i64,
        level: i64,
        payment_days: i64,
        fee_cents: i64,
        amount_cents: i64,
    ) -> Result<i64, AppError> {
        let id = sqlx::query(
            "INSERT INTO invoice_reminder (invoice_id, level, due_date, fee_cents, amount_cents)
             VALUES (?, ?, date('now', 'localtime', ?), ?, ?)",
        )
        .bind(invoice_id)
        .bind(level)
        .bind(format!("+{payment_days} days"))
        .bind(fee_cents)
        .bind(amount_cents)
        .execute(pool)
        .await?
        .last_insert_rowid();
        Ok(id)
    }

    pub async fn find_reminder(pool: &SqlitePool, id: i64) -> Result<Option<InvoiceReminder>, AppError> {
        let reminder = sqlx::query_as::<_, InvoiceReminder>(&format!("{SELECT_REMINDER} WHERE id = ?"))
            .bind(id)
            .fetch_optional(pool)
            .await?;
        Ok(reminder)
    }

    /// The reminders of an invoice, by level.
    pub async fn reminders_of(pool: &SqlitePool, invoice_id: i64) -> Result<Vec<InvoiceReminder>, AppError> {
        let reminders = sqlx::query_as::<_, InvoiceReminder>(&format!(
            "{SELECT_REMINDER} WHERE invoice_id = ? ORDER BY level"
        ))
        .bind(invoice_id)
        .fetch_all(pool)
        .await?;
        Ok(reminders)
    }

    pub async fn reminder_pdf(pool: &SqlitePool, id: i64) -> Result<Option<Vec<u8>>, AppError> {
        let pdf: Option<Option<Vec<u8>>> = sqlx::query_scalar("SELECT pdf FROM invoice_reminder WHERE id = ?")
            .bind(id)
            .fetch_optional(pool)
            .await?;
        Ok(pdf.flatten())
    }

    /// Stores the issued PDF; a PDF stored before is never replaced.
    pub async fn store_reminder_pdf(pool: &SqlitePool, id: i64, pdf: &[u8]) -> Result<(), AppError> {
        sqlx::query("UPDATE invoice_reminder SET pdf = ? WHERE id = ? AND pdf IS NULL")
            .bind(pdf)
            .bind(id)
            .execute(pool)
            .await?;
        Ok(())
    }

    /// Number of invoices issued for the order, withdrawn ones included.
    pub async fn count_for_order(pool: &SqlitePool, order_id: i64) -> Result<i64, AppError> {
        let count = sqlx::query_scalar("SELECT COUNT(*) FROM invoice WHERE customer_order_id = ?")
            .bind(order_id)
            .fetch_one(pool)
            .await?;
        Ok(count)
    }

    /// The order an invoice was issued for, its customer (the one the
    /// invoice went to, also after the order was reopened) and the order's note.
    pub async fn parties(pool: &SqlitePool, invoice_id: i64) -> Result<Option<(i64, i64, Option<String>)>, AppError> {
        let row = sqlx::query_as::<_, (i64, i64, Option<String>)>(
            "SELECT customer_order.id, COALESCE(sale.customer_id, customer_order.customer_id), customer_order.note
             FROM invoice
             JOIN sale ON sale.id = invoice.sale_id
             JOIN customer_order ON customer_order.id = invoice.customer_order_id
             WHERE invoice.id = ?",
        )
        .bind(invoice_id)
        .fetch_optional(pool)
        .await?;
        Ok(row)
    }

    /// Withdraws the invoice: it is marked cancelled, its sale too (keeping
    /// the customer it went to) with the stock given back, and the order is
    /// open again. All or nothing.
    pub async fn cancel(
        pool: &SqlitePool,
        invoice_id: i64,
        sale_id: i64,
        order_id: i64,
        customer_id: i64,
    ) -> Result<(), AppError> {
        let mut tx = pool.begin().await?;
        let cancelled = sqlx::query(
            "UPDATE invoice SET cancelled_at = CURRENT_TIMESTAMP WHERE id = ? AND cancelled_at IS NULL AND paid_on IS NULL",
        )
        .bind(invoice_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        if cancelled == 0 {
            // Paid or withdrawn at another computer a moment ago.
            return Err(AppError::Conflict(format!(
                "Rechnung {} ist bereits bezahlt oder storniert",
                super::qr_bill::invoice_number(invoice_id)
            )));
        }
        sqlx::query("UPDATE sale SET status = 'Cancelled', customer_id = ? WHERE id = ?")
            .bind(customer_id)
            .bind(sale_id)
            .execute(&mut *tx)
            .await?;
        // As for a return: a base article (ordered in options) has no stock.
        sqlx::query(
            "UPDATE article SET stock = stock + (
                 SELECT SUM(quantity) FROM sale_item WHERE sale_item.sale_id = ?1 AND sale_item.article_id = article.id
             ), updated_at = CURRENT_TIMESTAMP
             WHERE id IN (SELECT article_id FROM sale_item WHERE sale_id = ?1)
               AND (variant_group_id IS NULL
                    OR EXISTS (SELECT 1 FROM article_option_value WHERE article_option_value.article_id = article.id))",
        )
        .bind(sale_id)
        .execute(&mut *tx)
        .await?;
        sqlx::query("UPDATE customer_order SET sale_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND sale_id = ?")
            .bind(order_id)
            .bind(sale_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn pdf(pool: &SqlitePool, id: i64) -> Result<Option<Vec<u8>>, AppError> {
        let pdf: Option<Option<Vec<u8>>> = sqlx::query_scalar("SELECT pdf FROM invoice WHERE id = ?")
            .bind(id)
            .fetch_optional(pool)
            .await?;
        Ok(pdf.flatten())
    }

    /// Stores the issued PDF; a PDF stored before is never replaced.
    pub async fn store_pdf(pool: &SqlitePool, id: i64, pdf: &[u8]) -> Result<(), AppError> {
        sqlx::query("UPDATE invoice SET pdf = ? WHERE id = ? AND pdf IS NULL")
            .bind(pdf)
            .bind(id)
            .execute(pool)
            .await?;
        Ok(())
    }

    pub async fn set_paid_on(pool: &SqlitePool, id: i64, paid_on: Option<&str>) -> Result<(), AppError> {
        sqlx::query("UPDATE invoice SET paid_on = ? WHERE id = ?")
            .bind(paid_on)
            .bind(id)
            .execute(pool)
            .await?;
        Ok(())
    }
}
