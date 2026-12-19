use serde::{Deserialize, Serialize};

use crate::features::open_sale::model::OpenSale;

/// Port the main till listens on; fixed, so a phone's saved page and a
/// connected computer still find it after a restart.
pub const DEFAULT_PORT: u16 = 47800;

/// A phone stays connected until the main till disconnects it, or for this
/// long after it last sent a sale. A computer stays until disconnected.
pub const SESSION_SECONDS: u64 = 12 * 60 * 60;

/// How long a code for connecting a computer can be used.
pub const COMPUTER_CODE_SECONDS: u64 = 10 * 60;

/// The id phones use for the main till itself when choosing where to send a sale.
pub const MAIN_TILL_ID: &str = "main";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DeviceKind {
    /// Scans articles in the browser and sends them to a till.
    Phone,
    /// Another computer running this app on the main till's data.
    Computer,
    /// Shows the customer the sale of one till (`PairedDevice::till_id`).
    Display,
}

/// A phone, computer or customer display connected to this computer, the
/// main till. Kept in the config file, so connections survive a restart of
/// the main till.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedDevice {
    pub id: String,
    pub kind: DeviceKind,
    pub name: String,
    /// Sent with every request; whoever has it is this device.
    pub token: String,
    /// Unix seconds.
    pub paired_at: u64,
    /// Unix seconds: the last sale sent by a phone, the last request of a computer.
    pub last_active_at: u64,
    /// For a customer display: the till whose sale it shows (`MAIN_TILL_ID`
    /// or a connected computer's id), and no other.
    #[serde(default)]
    pub till_id: Option<String>,
}

impl PairedDevice {
    /// When a phone's connection runs out; a computer's or display's never does.
    pub fn expires_at(&self) -> Option<u64> {
        match self.kind {
            DeviceKind::Phone => Some(self.last_active_at + SESSION_SECONDS),
            DeviceKind::Computer | DeviceKind::Display => None,
        }
    }

    pub fn is_expired(&self, now: u64) -> bool {
        self.expires_at().is_some_and(|at| at <= now)
    }
}

/// This computer as the main till: whether devices may connect, and which are.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SharingConfig {
    pub enabled: bool,
    pub port: u16,
    /// Part of the QR code phones scan to connect.
    pub phone_secret: String,
    pub devices: Vec<PairedDevice>,
}

impl Default for SharingConfig {
    fn default() -> Self {
        Self { enabled: false, port: DEFAULT_PORT, phone_secret: String::new(), devices: Vec::new() }
    }
}

/// This computer connected to a main till, whose data it works on.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteConfig {
    /// Host and port, e.g. "192.168.1.20:47800".
    pub address: String,
    pub token: String,
    /// This computer's id at the main till, to recognise sales sent to it.
    pub device_id: String,
    pub main_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkAddress {
    /// The network adapter as Windows names it, e.g. "WLAN".
    pub adapter: String,
    pub ip: String,
    /// The page phones open, with the secret to connect.
    pub phone_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerCode {
    pub code: String,
    pub expires_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub id: String,
    pub kind: DeviceKind,
    pub name: String,
    pub paired_at: u64,
    pub last_active_at: u64,
    /// None for a computer or display: it stays until disconnected.
    pub expires_at: Option<u64>,
    /// For a customer display: the name of its till.
    pub till_name: Option<String>,
}

/// This computer as the main till, for the settings.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharingStatus {
    pub enabled: bool,
    /// Listening for devices right now.
    pub running: bool,
    /// Why it isn't listening although enabled, e.g. the port is taken.
    pub error: Option<String>,
    pub computer_name: String,
    pub port: u16,
    pub addresses: Vec<NetworkAddress>,
    pub computer_code: Option<ComputerCode>,
    pub devices: Vec<DeviceInfo>,
}

/// This computer connected to a main till, for the frontend to know where its data comes from.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteStatus {
    pub connected: bool,
    /// The main till answered the last request.
    pub online: bool,
    pub address: Option<String>,
    pub main_name: Option<String>,
    /// Why the main till doesn't answer, or that it ended the connection.
    pub error: Option<String>,
    /// The main till ended the connection; it can only be made anew.
    pub revoked: bool,
}

/// Something a computer connected to the main till must hear about.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum DeviceEvent {
    /// Data changed on the main till or another computer: reload what is shown.
    DataChanged,
    /// A phone sent a sale: every till shows its tab, with a notice.
    OpenSale { from: String, sale: OpenSaleSnapshot },
    /// An open sale was opened or changed at the till with the id `origin`
    /// (see `MAIN_TILL_ID`): every other till shows it as stored now.
    OpenSaleChanged { origin: String, sale: OpenSaleSnapshot },
    /// The till `by` (with the id `origin`, see `MAIN_TILL_ID`) completed or
    /// cancelled an open sale: every other till drops its tab.
    OpenSaleClosed { id: String, by: String, origin: String },
}

/// What the frontend of a till hears when another till closed an open sale.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedOpenSale {
    pub id: String,
    pub by: String,
}

/// The open sale as the frontend knows it; kept as JSON so events can be
/// passed on by a connected computer without knowing every field.
pub type OpenSaleSnapshot = serde_json::Value;

pub fn open_sale_snapshot(sale: &OpenSale) -> OpenSaleSnapshot {
    serde_json::to_value(sale).unwrap_or_default()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SequencedEvent {
    pub seq: u64,
    pub event: DeviceEvent,
}

/// Answer to a connected computer asking what happened since `after`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventBatch {
    /// The run of the main till the numbers belong to.
    pub epoch: String,
    pub seq: u64,
    pub events: Vec<SequencedEvent>,
    /// Events were missed: everything shown must be reloaded.
    pub resync: bool,
}

/// What the frontend of a till hears when a phone sent it a sale.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceivedOpenSale {
    pub from: String,
    pub sale: OpenSaleSnapshot,
}

// ----- Phones -----

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhonePairing {
    pub secret: String,
    pub name: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhonePaired {
    pub token: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhoneSession {
    pub device_name: String,
    pub shop_name: String,
    pub expires_at: u64,
    /// The texts to pick from for an article's extra information (Zusatztexte).
    pub note_presets: Vec<String>,
    /// The till is set up so that a phone can take a card payment with Tap to Pay.
    pub tap_to_pay: bool,
}

/// An article as a phone may add it to a sale.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhoneArticle {
    pub id: i64,
    pub code: String,
    pub name: String,
    pub internal_number: Option<String>,
    /// Before the promotion.
    pub total_price_cents: i64,
    pub discount_percent: f64,
    /// What is charged.
    pub sale_price_cents: i64,
    pub stock: i64,
    /// Held by sales open at a till.
    pub reserved: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhoneSaleItem {
    pub article_id: i64,
    pub quantity: i64,
    /// Extra information for this article; missing from a page loaded before
    /// the till was updated.
    #[serde(default)]
    pub note: Option<String>,
    /// The text picked from the presets, as the page sends it apart from `note`.
    #[serde(default)]
    pub note_preset: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhoneSale {
    pub label: Option<String>,
    pub items: Vec<PhoneSaleItem>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhoneSaleSent {
    /// The tab the sale shows up as, at every till.
    pub title: String,
}

/// What a phone needs to start paying its sale with Tap to Pay.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhonePayPrepared {
    /// Names the payment; what SumUp finds it by (`foreign-tx-id`).
    pub payment_id: String,
    pub title: String,
    /// What the till charges, in Rappen: decided here, not by the phone.
    pub total_cents: i64,
    pub affiliate_key: String,
    pub app_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhonePayCheck {
    pub payment_id: String,
    /// The sale as it was when the payment started: booked once SumUp has the payment.
    pub sale: PhoneSale,
    /// What the SumUp app reported (`smp-tx-code`), if it came back.
    #[serde(default)]
    pub tx_code: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PhonePayStatus {
    /// Paid at SumUp and booked as a sale.
    Paid,
    /// Paid at SumUp and booked before (by another check of the same phone).
    Closed,
    /// SumUp has the payment, but it isn't done yet.
    Pending,
    /// SumUp says it failed or was cancelled.
    Failed,
    /// SumUp doesn't know a payment (yet).
    NotFound,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhonePayResult {
    pub status: PhonePayStatus,
    pub total_cents: Option<i64>,
}

// ----- Computers -----

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerPairing {
    pub code: String,
    pub name: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerPaired {
    pub token: String,
    pub device_id: String,
    pub main_name: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCall {
    pub command: String,
    #[serde(default)]
    pub args: serde_json::Value,
}

// ----- Customer displays -----

/// The address a customer display opens to connect to a till.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayLink {
    pub adapter: String,
    pub ip: String,
    pub url: String,
}

/// A code connecting one display to the till that asked for it; it works
/// once and only for a few minutes.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayPairing {
    pub links: Vec<DisplayLink>,
    pub expires_at: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayPairingInput {
    pub secret: String,
    pub name: String,
}

/// What a display shows besides the sale.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplaySession {
    pub shop_name: String,
    /// As a data URL.
    pub logo: Option<String>,
    pub till_name: String,
    /// The thank-you line of the checkout, shown after a sale.
    pub thanks: String,
}

/// What the till shows its customer now, as its frontend describes it; the
/// version counts the changes, so a display only waits for newer ones.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayUpdate {
    pub version: u64,
    pub state: serde_json::Value,
}
