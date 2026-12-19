//! SumUp Solo through SumUp's Cloud API: the till sends the amount, the Solo
//! asks for the card, and the till asks for the result until there is one.
//! (SumUp can also call a web address with the result, but a till behind a
//! router can't be reached from outside, so it is polled.)

use std::time::Duration;

use reqwest::{Method, StatusCode};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::error::AppError;
use crate::features::devices::client::ensure_crypto_provider;

use super::CardTerminal;
use super::model::{CardPayment, CardPaymentStatus, FoundTransaction, PaidWith, TerminalOffer, TerminalReader, TerminalStatus};

pub const BASE_URL: &str = "https://api.sumup.com";
const CURRENCY: &str = "CHF";
const PAIR_CONFLICT: &str = "Das Kartenterminal wartet nicht auf eine Verbindung";
const NO_CONFLICT: &str = "SumUp lehnt die Anfrage in diesem Zustand ab";
const NOT_REFUNDABLE: &str = "Diese Zahlung kann bei SumUp nicht (mehr) erstattet werden";
const TIMEOUT: Duration = Duration::from_secs(15);

pub struct SumUpSolo {
    http: reqwest::Client,
    base_url: String,
    merchant_code: String,
    api_key: String,
    reader_id: Option<String>,
}

impl SumUpSolo {
    pub fn new(base_url: &str, merchant_code: &str, api_key: &str, reader_id: Option<&str>) -> Self {
        ensure_crypto_provider();
        Self {
            http: reqwest::Client::builder().timeout(TIMEOUT).build().unwrap_or_default(),
            base_url: base_url.trim_end_matches('/').to_string(),
            merchant_code: merchant_code.to_string(),
            api_key: api_key.to_string(),
            reader_id: reader_id.map(str::to_string),
        }
    }

    fn reader(&self) -> Result<&str, AppError> {
        self.reader_id.as_deref().ok_or_else(|| {
            AppError::Validation("Es ist noch kein Kartenterminal verbunden (Einstellungen → System)".into())
        })
    }

    fn readers_url(&self) -> String {
        format!("{}/v0.1/merchants/{}/readers", self.base_url, self.merchant_code)
    }

    /// Sends the request; the status and text of the answer, or the error to show.
    async fn send(&self, method: Method, url: String, body: Option<Value>) -> Result<(StatusCode, String), AppError> {
        let mut request = self.http.request(method, url).bearer_auth(&self.api_key);
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.map_err(|err| {
            if err.is_timeout() || err.is_connect() {
                AppError::Validation("SumUp ist nicht erreichbar. Bitte die Internetverbindung prüfen".into())
            } else {
                AppError::Validation("Die Verbindung zu SumUp ist fehlgeschlagen".into())
            }
        })?;
        let status = response.status();
        Ok((status, response.text().await.unwrap_or_default()))
    }

    /// Sends the request; the answer's JSON, or the error to show.
    async fn call(&self, method: Method, url: String, body: Option<Value>, conflict: &str) -> Result<Value, AppError> {
        let (status, text) = self.send(method, url, body).await?;
        if !status.is_success() {
            return Err(error_for(status, &text, conflict));
        }
        // Some answers (e.g. cancelling) have no body.
        Ok(serde_json::from_str(&text).unwrap_or(Value::Null))
    }

    /// One payment of the merchant by one of the identifiers SumUp knows it by (with the identifier the
    /// till sent along, if SumUp has it); none if SumUp has no such payment.
    async fn transaction_by(&self, parameter: &str, value: &str) -> Result<Option<(FoundTransaction, Option<String>)>, AppError> {
        let url = format!("{}/v2.1/merchants/{}/transactions", self.base_url, self.merchant_code);
        let (status, text) = self.send(Method::GET, format!("{url}?{parameter}={}", encode(value)), None).await?;
        if status == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !status.is_success() {
            return Err(error_for(status, &text, NO_CONFLICT));
        }
        let found: FoundJson = parse(serde_json::from_str(&text).unwrap_or(Value::Null))?;
        let transaction = FoundTransaction {
            status: transaction_status(&found.status),
            amount_cents: (found.amount * 100.0).round() as i64,
            currency: found.currency,
            client_transaction_id: found.client_transaction_id.filter(|id| !id.is_empty()),
        };
        Ok(Some((transaction, found.foreign_transaction_id)))
    }

    /// The payment a phone made with Tap to Pay. The code the SumUp app reported names exactly that attempt
    /// (it counts if SumUp has the identifier on that payment too); without it, the identifier the till sent
    /// along is looked up, which may also name an earlier, declined try.
    pub async fn find_transaction(&self, foreign_id: &str, code: Option<&str>) -> Result<Option<FoundTransaction>, AppError> {
        if let Some(code) = code.map(str::trim).filter(|code| !code.is_empty()) {
            let by_code = self
                .transaction_by("transaction_code", code)
                .await?
                .filter(|(_, foreign)| foreign.as_deref() == Some(foreign_id))
                .map(|(found, _)| found);
            if by_code.is_some() {
                return Ok(by_code);
            }
        }
        Ok(self.transaction_by("foreign_transaction_id", foreign_id).await?.map(|(found, _)| found))
    }
}

/// The message for a SumUp error, in words for the cashier.
fn error_for(status: StatusCode, body: &str, conflict: &str) -> AppError {
    let message = if body.contains("READER_BUSY") {
        "Das Kartenterminal ist noch mit einer Zahlung beschäftigt. Bitte einen Moment warten"
    } else if body.contains("amount_too_high") {
        "Der Betrag ist höher als das, was bei SumUp noch erstattet werden kann"
    } else if body.contains("READER_OFFLINE") {
        "Das Kartenterminal ist nicht erreichbar. Bitte prüfen, ob es eingeschaltet und mit dem Internet verbunden ist"
    } else {
        match status {
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                "SumUp hat den Schlüssel abgelehnt. Bitte Schlüssel und Händlercode in den Einstellungen prüfen"
            }
            StatusCode::NOT_FOUND => {
                "SumUp kennt das Kartenterminal oder den Händlercode nicht. Bitte in den Einstellungen prüfen oder neu verbinden"
            }
            StatusCode::CONFLICT => conflict,
            StatusCode::UNPROCESSABLE_ENTITY => "SumUp hat die Anfrage abgelehnt",
            _ => return AppError::Validation(format!("SumUp meldet einen Fehler ({})", status.as_u16())),
        }
    };
    AppError::Validation(message.into())
}

#[derive(Deserialize)]
struct Data<T> {
    data: T,
}

#[derive(Deserialize)]
struct Reader {
    id: String,
    name: String,
    #[serde(default)]
    status: String,
}

#[derive(Deserialize)]
struct Started {
    checkout_id: String,
}

#[derive(Deserialize)]
struct Checkout {
    status: String,
    /// SumUp documents "card"; Twint may be reported as "twint".
    #[serde(default)]
    payment_type: Option<String>,
    #[serde(default)]
    client_transaction_id: Option<String>,
}

#[derive(Deserialize)]
struct Transaction {
    id: String,
}

/// A payment as SumUp's transaction lookup reports it (amount in francs).
#[derive(Deserialize)]
struct FoundJson {
    status: String,
    amount: f64,
    currency: String,
    #[serde(default)]
    client_transaction_id: Option<String>,
    #[serde(default)]
    foreign_transaction_id: Option<String>,
}

fn transaction_status(status: &str) -> CardPaymentStatus {
    match status {
        "SUCCESSFUL" => CardPaymentStatus::Successful,
        "FAILED" => CardPaymentStatus::Failed,
        "CANCELLED" => CardPaymentStatus::Cancelled,
        // "PENDING", "REFUNDED" (not paid any more, nothing to book) and anything new: not a payment to book.
        _ => CardPaymentStatus::Pending,
    }
}

/// Percent-encodes a value for a query string.
fn encode(value: &str) -> String {
    value
        .bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

#[derive(Deserialize)]
struct ReaderStatus {
    status: String,
    #[serde(default)]
    state: String,
}

fn parse<T: for<'de> Deserialize<'de>>(value: Value) -> Result<T, AppError> {
    serde_json::from_value(value).map_err(|_| AppError::Validation("Die Antwort von SumUp ist unverständlich".into()))
}

fn payment_status(status: &str) -> CardPaymentStatus {
    match status {
        "successful" => CardPaymentStatus::Successful,
        "failed" => CardPaymentStatus::Failed,
        "cancelled" => CardPaymentStatus::Cancelled,
        // "pending", and anything SumUp may add: not decided yet.
        _ => CardPaymentStatus::Pending,
    }
}

fn state_label(state: &str) -> &'static str {
    match state {
        "WAITING_FOR_CARD" => "Wartet auf eine Karte",
        "SELECTING_TIP" => "Der Kunde wählt ein Trinkgeld",
        "WAITING_FOR_PIN" => "Der Kunde gibt die PIN ein",
        "WAITING_FOR_SIGNATURE" => "Wartet auf die Unterschrift",
        "UPDATING_FIRMWARE" => "Aktualisiert die Software",
        _ => "Bereit",
    }
}

impl CardTerminal for SumUpSolo {
    // The Solo offers both on its own, for a merchant set up for Twint.
    const OFFERS: TerminalOffer = TerminalOffer::CardAndTwint;
    const ID: &'static str = "sumUpSolo";

    async fn pair(&self, pairing_code: &str, name: &str) -> Result<TerminalReader, AppError> {
        let body = json!({ "pairing_code": pairing_code, "name": name });
        let reader: Reader = parse(self.call(Method::POST, self.readers_url(), Some(body), PAIR_CONFLICT).await?)?;
        if reader.status == "expired" {
            return Err(AppError::Validation("Der Code ist abgelaufen. Am Terminal einen neuen Code anzeigen".into()));
        }
        Ok(TerminalReader { id: reader.id, name: reader.name })
    }

    async fn status(&self) -> Result<TerminalStatus, AppError> {
        let url = format!("{}/{}/status", self.readers_url(), self.reader()?);
        let status: Data<ReaderStatus> = parse(self.call(Method::GET, url, None, NO_CONFLICT).await?)?;
        let online = status.data.status == "ONLINE";
        let detail = if online { state_label(&status.data.state) } else { "Nicht erreichbar" };
        Ok(TerminalStatus { online, detail: detail.into() })
    }

    async fn start_payment(&self, amount_cents: i64) -> Result<String, AppError> {
        if amount_cents <= 0 {
            return Err(AppError::Validation("Ein Betrag von 0 kann nicht mit der Karte bezahlt werden".into()));
        }
        let url = format!("{}/{}/checkout", self.readers_url(), self.reader()?);
        // No payment type: the Solo itself offers what the shop is set up for (card, Twint).
        let body = json!({ "total_amount": { "currency": CURRENCY, "value": amount_cents } });
        let started: Data<Started> = parse(self.call(Method::POST, url, Some(body), NO_CONFLICT).await?)?;
        Ok(started.data.checkout_id)
    }

    async fn payment(&self, payment_id: &str) -> Result<CardPayment, AppError> {
        let url = format!("{}/{}/checkout/{}", self.readers_url(), self.reader()?, payment_id);
        let checkout: Data<Checkout> = parse(self.call(Method::GET, url, None, NO_CONFLICT).await?)?;
        let paid_with = match checkout.data.payment_type.as_deref().map(str::to_ascii_lowercase).as_deref() {
            Some("twint") => Some(PaidWith::Twint),
            Some("card") => Some(PaidWith::Card),
            _ => None,
        };
        Ok(CardPayment {
            status: payment_status(&checkout.data.status),
            paid_with,
            payment_ref: checkout.data.client_transaction_id,
        })
    }

    async fn refund(&self, payment_ref: &str, amount_cents: i64) -> Result<(), AppError> {
        if amount_cents <= 0 {
            return Err(AppError::Validation("Ein Betrag von 0 kann nicht erstattet werden".into()));
        }
        // The payment is known by its client_transaction_id; the refund needs SumUp's transaction id.
        let lookup = format!("{}/v2.1/merchants/{}/transactions", self.base_url, self.merchant_code);
        let found = self.call(Method::GET, format!("{lookup}?client_transaction_id={payment_ref}"), None, NO_CONFLICT).await?;
        let transaction: Transaction = parse(found)?;
        let url = format!("{}/v1.0/merchants/{}/payments/{}/refunds", self.base_url, self.merchant_code, transaction.id);
        let body = json!({ "amount": amount_cents });
        self.call(Method::POST, url, Some(body), NOT_REFUNDABLE).await.map(|_| ())
    }

    async fn cancel_payment(&self) -> Result<(), AppError> {
        let url = format!("{}/{}/terminate", self.readers_url(), self.reader()?);
        self.call(Method::POST, url, None, NO_CONFLICT).await.map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use axum::extract::State;
    use axum::http::{HeaderMap, StatusCode as Code};
    use axum::routing::{get, post};
    use axum::{Json, Router};

    use super::*;

    type Seen = Arc<Mutex<Vec<String>>>;

    /// A SumUp that answers like its documentation, on a free local port.
    async fn fake_sumup(busy: bool) -> (String, Seen) {
        let seen: Seen = Arc::default();
        async fn note(seen: &Seen, headers: &HeaderMap, what: String) {
            let auth = headers.get("authorization").and_then(|v| v.to_str().ok()).unwrap_or("");
            seen.lock().unwrap().push(format!("{what} {auth}"));
        }
        let app = Router::new()
            .route(
                "/v0.1/merchants/MC1/readers",
                post(|State(seen): State<Seen>, headers: HeaderMap, Json(body): Json<Value>| async move {
                    note(&seen, &headers, format!("pair {} {}", body["pairing_code"], body["name"])).await;
                    (Code::CREATED, Json(json!({ "id": "rdr_1", "name": body["name"], "status": "paired" })))
                }),
            )
            .route(
                "/v0.1/merchants/MC1/readers/rdr_1/status",
                get(|| async { Json(json!({ "data": { "status": "ONLINE", "state": "WAITING_FOR_CARD" } })) }),
            )
            .route(
                "/v0.1/merchants/MC1/readers/rdr_1/checkout",
                post(move |State(seen): State<Seen>, headers: HeaderMap, Json(body): Json<Value>| async move {
                    if busy {
                        return (Code::UNPROCESSABLE_ENTITY, Json(json!({ "errors": { "detail": "READER_BUSY" } })));
                    }
                    note(&seen, &headers, format!("checkout {} {}", body["total_amount"]["value"], body["total_amount"]["currency"])).await;
                    (Code::CREATED, Json(json!({ "data": { "checkout_id": "co_1", "client_transaction_id": "t" } })))
                }),
            )
            .route(
                "/v0.1/merchants/MC1/readers/rdr_1/checkout/co_1",
                get(|| async {
                    Json(json!({ "data": { "status": "successful", "payment_type": "card", "client_transaction_id": "t-1" } }))
                }),
            )
            .route(
                "/v2.1/merchants/MC1/transactions",
                get(|State(seen): State<Seen>, axum::extract::Query(q): axum::extract::Query<std::collections::HashMap<String, String>>| async move {
                    if let Some(foreign) = q.get("foreign_transaction_id") {
                        seen.lock().unwrap().push(format!("by foreign {foreign}"));
                        return if foreign == "sale-1" {
                            (Code::OK, Json(json!({ "id": "tx-uuid", "status": "SUCCESSFUL", "amount": 12.5, "currency": "CHF", "client_transaction_id": "t-2", "foreign_transaction_id": "sale-1" })))
                        } else {
                            (Code::NOT_FOUND, Json(json!({ "error_code": "NOT_FOUND" })))
                        };
                    }
                    if let Some(code) = q.get("transaction_code") {
                        seen.lock().unwrap().push(format!("by code {code}"));
                        return match code.as_str() {
                            "TX1" => (Code::OK, Json(json!({ "status": "PENDING", "amount": 3.0, "currency": "CHF", "foreign_transaction_id": "sale-2" }))),
                            "TX9" => (Code::OK, Json(json!({ "status": "SUCCESSFUL", "amount": 3.0, "currency": "CHF", "foreign_transaction_id": "other" }))),
                            _ => (Code::NOT_FOUND, Json(json!({}))),
                        };
                    }
                    seen.lock().unwrap().push(format!("lookup {}", q["client_transaction_id"]));
                    if q["client_transaction_id"] == "t-1" {
                        (Code::OK, Json(json!({ "id": "tx-uuid", "client_transaction_id": "t-1" })))
                    } else {
                        (Code::NOT_FOUND, Json(json!({})))
                    }
                }),
            )
            .route(
                "/v1.0/merchants/MC1/payments/tx-uuid/refunds",
                post(|State(seen): State<Seen>, Json(body): Json<Value>| async move {
                    seen.lock().unwrap().push(format!("refund {}", body["amount"]));
                    if body["amount"] == 9999 {
                        return (Code::UNPROCESSABLE_ENTITY, Json(json!({ "errors": [{ "reason": "amount_too_high" }] })));
                    }
                    (Code::CREATED, Json(json!({})))
                }),
            )
            .route("/v0.1/merchants/MC1/readers/rdr_1/terminate", post(|| async { Code::ACCEPTED }))
            .with_state(seen.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (url, seen)
    }

    fn solo(url: &str, reader: Option<&str>) -> SumUpSolo {
        SumUpSolo::new(url, "MC1", "sup_sk_test", reader)
    }

    #[tokio::test]
    async fn pairs_pays_and_cancels_as_sumup_documents() {
        let (url, seen) = fake_sumup(false).await;
        let reader = solo(&url, None).pair("ABCD1234", "Kasse 1").await.unwrap();
        assert_eq!((reader.id.as_str(), reader.name.as_str()), ("rdr_1", "Kasse 1"));

        let terminal = solo(&url, Some("rdr_1"));
        let status = terminal.status().await.unwrap();
        assert!(status.online);
        assert_eq!(status.detail, "Wartet auf eine Karte");

        let id = terminal.start_payment(1995).await.unwrap();
        assert_eq!(id, "co_1");
        let payment = terminal.payment(&id).await.unwrap();
        assert_eq!((payment.status, payment.paid_with), (CardPaymentStatus::Successful, Some(PaidWith::Card)));
        assert_eq!(payment.payment_ref.as_deref(), Some("t-1"));
        terminal.cancel_payment().await.unwrap();

        // A refund finds the transaction by its reference, then refunds the amount.
        terminal.refund("t-1", 1250).await.unwrap();
        let too_much = terminal.refund("t-1", 9999).await.unwrap_err().to_string();
        assert!(too_much.contains("noch erstattet werden kann"), "{too_much}");
        let unknown = terminal.refund("t-x", 100).await.unwrap_err().to_string();
        assert!(unknown.contains("kennt das Kartenterminal"), "{unknown}");
        assert!(terminal.refund("t-1", 0).await.is_err());

        let seen = seen.lock().unwrap();
        assert_eq!(seen[0], "pair \"ABCD1234\" \"Kasse 1\" Bearer sup_sk_test");
        assert_eq!(seen[1], "checkout 1995 \"CHF\" Bearer sup_sk_test", "exact Rappen, no rounding");
        assert!(seen.contains(&"lookup t-1".to_string()) && seen.contains(&"refund 1250".to_string()));
    }

    #[tokio::test]
    async fn a_tap_to_pay_payment_is_found_by_what_the_till_sent_along() {
        let (url, seen) = fake_sumup(false).await;
        let terminal = solo(&url, None);
        let paid = terminal.find_transaction("sale-1", None).await.unwrap().unwrap();
        assert_eq!((paid.status, paid.amount_cents, paid.currency.as_str()), (CardPaymentStatus::Successful, 1250, "CHF"));
        assert_eq!(paid.client_transaction_id.as_deref(), Some("t-2"), "a refund looks the payment up by this");

        // Unknown: nothing found. The code of the SumUp app counts only if the payment carries the same identifier.
        assert!(terminal.find_transaction("sale-9", None).await.unwrap().is_none());
        let pending = terminal.find_transaction("sale-2", Some("TX1")).await.unwrap().unwrap();
        assert_eq!(pending.status, CardPaymentStatus::Pending);
        assert!(terminal.find_transaction("sale-2", Some("TX9")).await.unwrap().is_none(), "someone else's payment");
        assert!(seen.lock().unwrap().contains(&"by foreign sale-1".to_string()));
        assert_eq!(encode("a b/ü"), "a%20b%2F%C3%BC");
    }

    #[tokio::test]
    async fn errors_are_said_in_german() {
        let (url, _) = fake_sumup(true).await;
        let terminal = solo(&url, Some("rdr_1"));
        let busy = terminal.start_payment(500).await.unwrap_err().to_string();
        assert!(busy.contains("beschäftigt"), "{busy}");
        // A reader that SumUp doesn't know.
        let unknown = solo(&url, Some("rdr_x")).status().await.unwrap_err().to_string();
        assert!(unknown.contains("kennt das Kartenterminal"), "{unknown}");
        // Not paired yet, and nothing to pay.
        assert!(solo(&url, None).status().await.unwrap_err().to_string().contains("noch kein Kartenterminal"));
        assert!(terminal.start_payment(0).await.is_err());
        // Nobody answers there.
        let nobody = solo("http://127.0.0.1:1", Some("rdr_1")).status().await.unwrap_err().to_string();
        assert!(nobody.contains("nicht erreichbar"), "{nobody}");
    }

    #[test]
    fn unknown_states_wait_and_wrong_keys_are_named() {
        assert_eq!(payment_status("pending"), CardPaymentStatus::Pending);
        assert_eq!(payment_status("something new"), CardPaymentStatus::Pending);
        assert_eq!(payment_status("failed"), CardPaymentStatus::Failed);
        assert_eq!(payment_status("cancelled"), CardPaymentStatus::Cancelled);
        assert!(error_for(StatusCode::UNAUTHORIZED, "", NO_CONFLICT).to_string().contains("Schlüssel abgelehnt"));
        assert!(error_for(StatusCode::INTERNAL_SERVER_ERROR, "", NO_CONFLICT).to_string().contains("500"));
    }
}
