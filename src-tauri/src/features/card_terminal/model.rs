use serde::{Deserialize, Serialize};

/// What the config file keeps of the card terminal of this computer.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(tag = "provider", rename_all = "camelCase")]
pub enum CardTerminalConfig {
    #[default]
    None,
    SumUpSolo(SumUpSoloConfig),
    /// A provider of a newer version: this one can't use it, but must still read the config.
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SumUpSoloConfig {
    /// e.g. "MC0X0ABC".
    pub merchant_code: String,
    /// The API key, encrypted for this Windows user (see secret.rs); never leaves the backend.
    pub api_key: Option<String>,
    /// The paired Solo.
    pub reader_id: Option<String>,
    pub reader_name: String,
    /// For Tap to Pay on a phone (SumUp's app switch): the affiliate key of the SumUp developer account. No secret.
    pub affiliate_key: String,
    /// The application identifier the affiliate key was created for (Android).
    pub app_id: String,
}

/// What the settings page sees: everything but the keys.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CardTerminalSettings {
    #[serde(flatten)]
    pub provider: ProviderSettings,
    /// The checkout can start card payments on the terminal.
    pub ready: bool,
    /// What the terminal takes payments for; none while no provider is chosen.
    pub offers: Option<TerminalOffer>,
    /// The providers this computer can refund payments of: the chosen one and
    /// earlier ones whose access is still kept (it needs no connected terminal).
    pub refund_providers: Vec<String>,
    /// Access of providers that are not the chosen one any more.
    pub stored_terminals: Vec<StoredTerminal>,
}

/// An earlier provider whose access is kept to refund its payments.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredTerminal {
    pub provider: String,
    pub merchant_code: String,
}

/// Which payment methods of the checkout a terminal takes. Each provider
/// says so (`CardTerminal::OFFERS`): the Solo offers card and Twint together
/// and can't be told to offer one, so the checkout shows one button for both.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)] // `Card` and `Twint` are for providers that take only one of them
pub enum TerminalOffer {
    Card,
    Twint,
    CardAndTwint,
}

/// How a payment was made at the terminal, where the provider says.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PaidWith {
    Card,
    Twint,
}

/// A payment started at the terminal whose sale isn't booked yet. Kept in
/// the config file so that it isn't forgotten, and charged again, when the
/// checkout is closed or the app restarted meanwhile.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingCardPayment {
    /// What the payment is for: the open sale or the order.
    pub reference: String,
    /// For the cashier, e.g. the name of the sale.
    pub label: String,
    pub payment_id: String,
    pub amount_cents: i64,
    /// Seconds since 1970.
    pub started_at: i64,
}

/// A refund at the terminal's provider that isn't done: it failed, or it has
/// to be done by hand (no reference, e.g. a sale from before). Kept in the
/// config file until it is done, so that a booked return is never left
/// without its money going back.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingCardRefund {
    /// The return it belongs to.
    pub reference: String,
    pub label: String,
    pub amount_cents: i64,
    /// The payment to refund; none: it has to be refunded by hand.
    pub payment_ref: Option<String>,
    /// The provider that took the payment: where the refund goes.
    #[serde(default)]
    pub provider: Option<String>,
    pub started_at: i64,
    /// Why the last try failed.
    pub error: Option<String>,
}

/// What came of asking the provider for a refund.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RefundOutcome {
    /// The provider took the refund.
    pub refunded: bool,
    /// Why not, in words for the cashier; none if it has to be done by hand.
    pub error: Option<String>,
}

/// The answer to starting a payment.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartedCardPayment {
    pub payment_id: String,
    /// The provider's reference of the payment once it is paid, kept with the sale to refund it.
    pub payment_ref: Option<String>,
    /// The terminal took this money already (an earlier try for the same sale): don't charge again.
    pub already_paid: bool,
    pub paid_with: Option<PaidWith>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "provider", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ProviderSettings {
    None,
    SumUpSolo {
        merchant_code: String,
        api_key_set: bool,
        reader_id: Option<String>,
        reader_name: String,
        affiliate_key: String,
        app_id: String,
    },
}

/// What the settings page saves. A key left out keeps the saved one.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "provider", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum CardTerminalInput {
    None,
    SumUpSolo {
        merchant_code: String,
        api_key: Option<String>,
        /// Left out: the saved one stays. Empty: removed.
        #[serde(default)]
        affiliate_key: Option<String>,
        #[serde(default)]
        app_id: Option<String>,
    },
}

/// A payment SumUp has on record, found by what the till sent along.
#[derive(Debug, Clone)]
pub struct FoundTransaction {
    pub status: CardPaymentStatus,
    pub amount_cents: i64,
    pub currency: String,
    /// What a refund looks the payment up by.
    pub client_transaction_id: Option<String>,
}

/// A terminal connected to the account.
#[derive(Debug, Clone)]
pub struct TerminalReader {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalStatus {
    pub online: bool,
    /// For the cashier, e.g. "Bereit".
    pub detail: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CardPaymentStatus {
    Pending,
    Successful,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CardPayment {
    pub status: CardPaymentStatus,
    pub paid_with: Option<PaidWith>,
    /// The provider's reference of the payment (SumUp: client_transaction_id).
    pub payment_ref: Option<String>,
}
