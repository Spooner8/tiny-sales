use tauri::AppHandle;

use crate::config;
use crate::error::AppError;

use super::model::{
    CardPayment, CardPaymentStatus, CardTerminalInput, CardTerminalSettings, PendingCardPayment, PendingCardRefund,
    RefundOutcome, StartedCardPayment, TerminalStatus,
};
use super::service::CardTerminalService;

const DEFAULT_READER_NAME: &str = "Tiny Sales Kasse";

#[tauri::command]
pub async fn get_card_terminal_settings(app: AppHandle) -> Result<CardTerminalSettings, AppError> {
    let cfg = config::load_config(&app)?;
    Ok(CardTerminalService::settings(&cfg.card_terminal, &cfg.other_card_terminals))
}

#[tauri::command]
pub async fn save_card_terminal_settings(
    app: AppHandle,
    input: CardTerminalInput,
) -> Result<CardTerminalSettings, AppError> {
    config::update_config(&app, |cfg| {
        CardTerminalService::save(&mut cfg.card_terminal, &mut cfg.other_card_terminals, input)?;
        Ok(CardTerminalService::settings(&cfg.card_terminal, &cfg.other_card_terminals))
    })?
}

/// Deletes the access kept of a provider the shop switched away from. Open
/// refunds to its payments then have to be done by hand.
#[tauri::command]
pub async fn forget_card_terminal(app: AppHandle, provider: String) -> Result<CardTerminalSettings, AppError> {
    config::update_config(&app, |cfg| {
        CardTerminalService::forget(&mut cfg.other_card_terminals, &provider);
        CardTerminalService::settings(&cfg.card_terminal, &cfg.other_card_terminals)
    })
}

/// Connects the terminal showing `pairing_code` to the account of the saved key.
#[tauri::command]
pub async fn setup_card_terminal(
    app: AppHandle,
    pairing_code: String,
    name: Option<String>,
) -> Result<CardTerminalSettings, AppError> {
    let code = CardTerminalService::check_pairing_code(&pairing_code)?;
    let name = name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty()).unwrap_or(DEFAULT_READER_NAME.into());
    let current = config::load_config(&app)?.card_terminal;
    let reader = CardTerminalService::open_live(&current)?.pair(&code, &name).await?;
    config::update_config(&app, |cfg| {
        cfg.card_terminal = CardTerminalService::with_reader(&cfg.card_terminal, &reader);
        CardTerminalService::settings(&cfg.card_terminal, &cfg.other_card_terminals)
    })
}

/// Whether the terminal answers, e.g. to try the settings.
#[tauri::command]
pub async fn test_card_terminal(app: AppHandle) -> Result<TerminalStatus, AppError> {
    let cfg = config::load_config(&app)?.card_terminal;
    CardTerminalService::open_live(&cfg)?.status().await
}

/// Sends `amount_cents` to the terminal. `reference` names what is paid
/// (the sale), `label` says it to the cashier: a payment started before for
/// the same reference is resumed instead of charging the customer again.
#[tauri::command]
pub async fn start_card_payment(
    app: AppHandle,
    amount_cents: i64,
    reference: String,
    label: String,
) -> Result<StartedCardPayment, AppError> {
    let cfg = config::load_config(&app)?;
    let terminal = CardTerminalService::open_live(&cfg.card_terminal)?;
    if let Some(earlier) = cfg.card_payments.iter().find(|p| p.reference == reference) {
        // If SumUp can't be asked, nothing is charged: better an error than a second charge.
        let payment = terminal.payment(&earlier.payment_id).await?;
        match CardTerminalService::resume(earlier, amount_cents, &payment)? {
            Some(started) => return Ok(started),
            None => forget_payment(&app, |p| p.reference == reference)?,
        }
    }
    let payment_id = terminal.start_payment(amount_cents).await?;
    let pending = PendingCardPayment {
        reference,
        label,
        payment_id: payment_id.clone(),
        amount_cents,
        started_at: now_seconds(),
    };
    config::update_config(&app, |cfg| cfg.card_payments.push(pending))?;
    Ok(StartedCardPayment { payment_id, payment_ref: None, already_paid: false, paid_with: None })
}

#[tauri::command]
pub async fn get_card_payment(app: AppHandle, payment_id: String) -> Result<CardPayment, AppError> {
    let cfg = config::load_config(&app)?.card_terminal;
    let payment = CardTerminalService::open_live(&cfg)?.payment(&payment_id).await?;
    // Nothing was charged: nothing to remember.
    if matches!(payment.status, CardPaymentStatus::Failed | CardPaymentStatus::Cancelled) {
        forget_payment(&app, |p| p.payment_id == payment_id)?;
    }
    Ok(payment)
}

/// The sale of `reference` is booked: its payment is no longer open.
#[tauri::command]
pub async fn clear_card_payment(app: AppHandle, reference: String) -> Result<(), AppError> {
    forget_payment(&app, |p| p.reference == reference)
}

/// Refunds `amount_cents` of a booked return to the card it was paid with.
/// The return is booked already, so this is remembered until it is done: a
/// failure (or a sale without reference) stays in the list of open refunds.
#[tauri::command]
pub async fn refund_card_payment(
    app: AppHandle,
    reference: String,
    label: String,
    amount_cents: i64,
    payment_ref: Option<String>,
    provider: Option<String>,
) -> Result<RefundOutcome, AppError> {
    let entry = PendingCardRefund {
        reference: reference.clone(),
        label,
        amount_cents,
        payment_ref,
        provider,
        started_at: now_seconds(),
        error: None,
    };
    config::update_config(&app, |cfg| {
        cfg.card_refunds.retain(|r| r.reference != reference);
        cfg.card_refunds.push(entry.clone());
    })?;
    run_refund(&app, &entry).await
}

/// Tries an open refund again.
#[tauri::command]
pub async fn retry_card_refund(app: AppHandle, reference: String) -> Result<RefundOutcome, AppError> {
    let entry = config::load_config(&app)?
        .card_refunds
        .into_iter()
        .find(|r| r.reference == reference)
        .ok_or_else(|| AppError::NotFound("Die Rückerstattung ist nicht mehr offen".into()))?;
    run_refund(&app, &entry).await
}

/// The refund was done by hand: it is no longer open.
#[tauri::command]
pub async fn clear_card_refund(app: AppHandle, reference: String) -> Result<(), AppError> {
    config::update_config(&app, |cfg| cfg.card_refunds.retain(|r| r.reference != reference))
}

#[tauri::command]
pub async fn list_card_refunds(app: AppHandle) -> Result<Vec<PendingCardRefund>, AppError> {
    Ok(config::load_config(&app)?.card_refunds)
}

/// Payments the terminal took (or may have) whose sale isn't booked.
#[tauri::command]
pub async fn list_card_payments(app: AppHandle) -> Result<Vec<PendingCardPayment>, AppError> {
    Ok(config::load_config(&app)?.card_payments)
}

#[tauri::command]
pub async fn cancel_card_payment(app: AppHandle) -> Result<(), AppError> {
    let cfg = config::load_config(&app)?.card_terminal;
    CardTerminalService::open_live(&cfg)?.cancel_payment().await
}

fn forget_payment(app: &AppHandle, matches: impl Fn(&PendingCardPayment) -> bool) -> Result<(), AppError> {
    config::update_config(app, |cfg| cfg.card_payments.retain(|p| !matches(p)))
}

fn now_seconds() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

async fn run_refund(app: &AppHandle, entry: &PendingCardRefund) -> Result<RefundOutcome, AppError> {
    // Without the reference of the payment and its provider it can only be refunded by hand.
    let (Some(payment_ref), Some(provider)) = (&entry.payment_ref, &entry.provider) else {
        return Ok(RefundOutcome { refunded: false, error: None });
    };
    // It goes to the provider that took the payment, with that provider's access, connected terminal or not.
    let cfg = config::load_config(app)?;
    let result = match CardTerminalService::access_for(&cfg.card_terminal, &cfg.other_card_terminals, provider) {
        Some(access) => match CardTerminalService::open_live(access) {
            Ok(terminal) => terminal.refund(payment_ref, entry.amount_cents).await,
            Err(err) => Err(err),
        },
        None => Err(AppError::Validation(
            "Für den Anbieter dieser Zahlung ist auf diesem Computer kein Zugang gespeichert. Bitte im Konto des Anbieters von Hand erstatten".into(),
        )),
    };
    let reference = entry.reference.clone();
    match result {
        Ok(()) => {
            config::update_config(app, |cfg| cfg.card_refunds.retain(|r| r.reference != reference))?;
            Ok(RefundOutcome { refunded: true, error: None })
        }
        Err(err) => {
            let message = err.to_string();
            let stored = message.clone();
            config::update_config(app, |cfg| {
                if let Some(open) = cfg.card_refunds.iter_mut().find(|r| r.reference == reference) {
                    open.error = Some(stored);
                }
            })?;
            Ok(RefundOutcome { refunded: false, error: Some(message) })
        }
    }
}
