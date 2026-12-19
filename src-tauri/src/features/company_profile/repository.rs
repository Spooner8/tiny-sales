use sqlx::SqlitePool;

use crate::error::AppError;

use super::model::CompanyProfile;

pub struct CompanyProfileRepository;

impl CompanyProfileRepository {
    pub async fn get(pool: &SqlitePool) -> Result<CompanyProfile, AppError> {
        let profile = sqlx::query_as::<_, CompanyProfile>(
            "SELECT name, street, postal_city, phone, website, vat_number, receipt_thanks, receipt_signature,
                    receipt_thanks_informal, receipt_signature_informal, checkout_address_form, logo, logo_mark, display_logo,
                    iban, invoice_payment_days, vat_rate_percent, reminder_payment_days, reminder_fee_cents
             FROM company_profile WHERE id = 1",
        )
        .fetch_one(pool)
        .await?;
        Ok(profile)
    }

    pub async fn save(pool: &SqlitePool, profile: &CompanyProfile) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE company_profile SET
                name = ?, street = ?, postal_city = ?, phone = ?, website = ?, vat_number = ?,
                receipt_thanks = ?, receipt_signature = ?, receipt_thanks_informal = ?,
                receipt_signature_informal = ?, checkout_address_form = ?, logo = ?, logo_mark = ?, display_logo = ?,
                iban = ?, invoice_payment_days = ?, vat_rate_percent = ?, reminder_payment_days = ?,
                reminder_fee_cents = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = 1",
        )
        .bind(&profile.name)
        .bind(&profile.street)
        .bind(&profile.postal_city)
        .bind(&profile.phone)
        .bind(&profile.website)
        .bind(&profile.vat_number)
        .bind(&profile.receipt_thanks)
        .bind(&profile.receipt_signature)
        .bind(&profile.receipt_thanks_informal)
        .bind(&profile.receipt_signature_informal)
        .bind(&profile.checkout_address_form)
        .bind(&profile.logo)
        .bind(&profile.logo_mark)
        .bind(&profile.display_logo)
        .bind(&profile.iban)
        .bind(profile.invoice_payment_days)
        .bind(profile.vat_rate_percent)
        .bind(profile.reminder_payment_days)
        .bind(profile.reminder_fee_cents)
        .execute(pool)
        .await?;
        Ok(())
    }
}
