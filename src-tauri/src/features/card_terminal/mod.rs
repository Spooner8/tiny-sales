//! Card terminals the checkout can start a card payment on, so the amount
//! doesn't have to be typed in again.
//!
//! Per computer, like the receipt printer: each has its own terminal, and the
//! key lives in this computer's config, encrypted for the Windows user. To
//! add a provider: a variant in `model.rs`, a module like `sumup.rs`
//! implementing `CardTerminal`, and its arm in `service.rs`.

pub mod commands;
pub mod model;
mod secret;
pub mod service;
mod sumup;

use crate::error::AppError;
use model::{CardPayment, TerminalOffer, TerminalReader, TerminalStatus};

/// What the checkout needs from a card terminal, whichever provider it is.
pub(crate) trait CardTerminal {
    /// Which payment methods the terminal takes; every provider says it explicitly.
    const OFFERS: TerminalOffer;
    /// Names the provider in the config and with the sales it took payments for: never change it.
    const ID: &'static str;
    /// Connects the terminal that shows `pairing_code`.
    async fn pair(&self, pairing_code: &str, name: &str) -> Result<TerminalReader, AppError>;
    /// Whether the terminal can be reached.
    async fn status(&self) -> Result<TerminalStatus, AppError>;
    /// Sends the amount to the terminal; returns the id to ask about it.
    async fn start_payment(&self, amount_cents: i64) -> Result<String, AppError>;
    async fn payment(&self, payment_id: &str) -> Result<CardPayment, AppError>;
    /// Refunds `amount_cents` of the paid payment `payment_ref` (as the payment reported it).
    async fn refund(&self, payment_ref: &str, amount_cents: i64) -> Result<(), AppError>;
    /// Stops the payment while the terminal still waits for the card.
    async fn cancel_payment(&self) -> Result<(), AppError>;
}
