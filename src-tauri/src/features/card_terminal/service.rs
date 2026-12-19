use crate::error::AppError;

use super::CardTerminal;
use super::model::{
    CardPayment, CardPaymentStatus, CardTerminalConfig, FoundTransaction, CardTerminalInput, CardTerminalSettings, ProviderSettings, SumUpSoloConfig,
    PendingCardPayment, StartedCardPayment, StoredTerminal, TerminalOffer, TerminalReader, TerminalStatus,
};
use super::secret;
use super::sumup::{self, SumUpSolo};

/// The terminal of the config, whichever provider it is: add a variant (and
/// its arm in each method) for a new provider.
pub enum Terminal {
    SumUpSolo(SumUpSolo),
}

pub struct CardTerminalService;

impl CardTerminalService {
    /// What the settings page shows: the key itself never leaves the backend.
    pub fn settings(config: &CardTerminalConfig, others: &[CardTerminalConfig]) -> CardTerminalSettings {
        let provider = match config {
            CardTerminalConfig::None | CardTerminalConfig::Unknown => ProviderSettings::None,
            CardTerminalConfig::SumUpSolo(solo) => ProviderSettings::SumUpSolo {
                merchant_code: solo.merchant_code.clone(),
                api_key_set: solo.api_key.is_some(),
                reader_id: solo.reader_id.clone(),
                reader_name: solo.reader_name.clone(),
                affiliate_key: solo.affiliate_key.clone(),
                app_id: solo.app_id.clone(),
            },
        };
        let stored_terminals = others
            .iter()
            .filter_map(|other| match other {
                CardTerminalConfig::SumUpSolo(solo) => {
                    Some(StoredTerminal { provider: SumUpSolo::ID.into(), merchant_code: solo.merchant_code.clone() })
                }
                _ => None,
            })
            .collect();
        CardTerminalSettings {
            provider,
            ready: Self::is_ready(config),
            offers: Self::offers(config),
            refund_providers: Self::refund_providers(config, others),
            stored_terminals,
        }
    }

    pub fn provider_id(config: &CardTerminalConfig) -> Option<&'static str> {
        match config {
            CardTerminalConfig::None | CardTerminalConfig::Unknown => None,
            CardTerminalConfig::SumUpSolo(_) => Some(SumUpSolo::ID),
        }
    }

    /// Whether the access (key and merchant) is there: enough to refund, a connected terminal isn't needed.
    fn has_access(config: &CardTerminalConfig) -> bool {
        match config {
            CardTerminalConfig::None | CardTerminalConfig::Unknown => false,
            CardTerminalConfig::SumUpSolo(solo) => solo.api_key.is_some() && !solo.merchant_code.is_empty(),
        }
    }

    /// The providers payments can be refunded at from this computer.
    pub fn refund_providers(config: &CardTerminalConfig, others: &[CardTerminalConfig]) -> Vec<String> {
        std::iter::once(config)
            .chain(others)
            .filter(|c| Self::has_access(c))
            .filter_map(|c| Self::provider_id(c).map(String::from))
            .collect()
    }

    /// The access to refund a payment of `provider` with: the chosen provider's or a kept one.
    pub fn access_for<'a>(
        config: &'a CardTerminalConfig,
        others: &'a [CardTerminalConfig],
        provider: &str,
    ) -> Option<&'a CardTerminalConfig> {
        std::iter::once(config)
            .chain(others)
            .find(|c| Self::provider_id(c) == Some(provider) && Self::has_access(c))
    }

    /// Switches to the provider of `input`, keeping the access of the one left
    /// (to refund its payments) and taking up what was kept of the new one.
    pub fn save(
        current: &mut CardTerminalConfig,
        others: &mut Vec<CardTerminalConfig>,
        input: CardTerminalInput,
    ) -> Result<(), AppError> {
        let target = match &input {
            CardTerminalInput::None => None,
            CardTerminalInput::SumUpSolo { .. } => Some(SumUpSolo::ID),
        };
        let base = if Self::provider_id(current) == target {
            current.clone()
        } else {
            // Another provider: the one in use is kept aside, the target's earlier access comes back.
            let kept = others.iter().position(|c| target.is_some() && Self::provider_id(c) == target);
            let restored = kept.map(|i| others.remove(i));
            if Self::provider_id(current).is_some() {
                others.retain(|c| Self::provider_id(c) != Self::provider_id(current));
                others.push(current.clone());
            }
            restored.unwrap_or_default()
        };
        *current = Self::apply(&base, input)?;
        Ok(())
    }

    /// Deletes the kept access of `provider` (key included).
    pub fn forget(others: &mut Vec<CardTerminalConfig>, provider: &str) {
        others.retain(|c| Self::provider_id(c) != Some(provider));
    }

    /// The config after saving `input`. Settings can be saved half-done
    /// while setting up; a key left out keeps the saved one.
    pub fn apply(current: &CardTerminalConfig, input: CardTerminalInput) -> Result<CardTerminalConfig, AppError> {
        match input {
            CardTerminalInput::None => Ok(CardTerminalConfig::None),
            CardTerminalInput::SumUpSolo { merchant_code, api_key, affiliate_key, app_id } => {
                let merchant_code = merchant_code.trim().to_string();
                if !merchant_code.chars().all(|c| c.is_ascii_alphanumeric()) {
                    return Err(AppError::Validation("Der Händlercode besteht nur aus Buchstaben und Ziffern".into()));
                }
                let before = match current {
                    CardTerminalConfig::SumUpSolo(solo) => solo.clone(),
                    _ => SumUpSoloConfig::default(),
                };
                let api_key = match api_key.as_deref().map(str::trim).filter(|key| !key.is_empty()) {
                    Some(key) => Some(secret::protect(key)?),
                    None => before.api_key.clone(),
                };
                // A terminal is paired to the merchant: another merchant needs its own.
                let same_merchant = before.merchant_code == merchant_code;
                let keep_or_set = |new: Option<String>, old: &str| new.map(|text| text.trim().to_string()).unwrap_or_else(|| old.to_string());
                let affiliate_key = keep_or_set(affiliate_key, &before.affiliate_key);
                let app_id = keep_or_set(app_id, &before.app_id);
                if !affiliate_key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
                    return Err(AppError::Validation("Der Affiliate-Key enthält ungültige Zeichen".into()));
                }
                // The key is what the SumUp account shows in the list of keys; the app ID is what was typed when creating it.
                if app_id.starts_with("sup_afk_") {
                    return Err(AppError::Validation(
                        "Das ist der Affiliate-Key, nicht die App-ID. Die App-ID ist die «Application identifier», die beim Erstellen des Keys eingegeben wurde".into(),
                    ));
                }
                if app_id.chars().any(char::is_control) || app_id.chars().count() > 100 {
                    return Err(AppError::Validation("Die App-ID ist ungültig".into()));
                }
                Ok(CardTerminalConfig::SumUpSolo(SumUpSoloConfig {
                    merchant_code,
                    api_key,
                    affiliate_key,
                    app_id,
                    reader_id: before.reader_id.filter(|_| same_merchant),
                    reader_name: if same_merchant { before.reader_name } else { String::new() },
                }))
            }
        }
    }

    /// The config once `reader` is connected.
    pub fn with_reader(config: &CardTerminalConfig, reader: &TerminalReader) -> CardTerminalConfig {
        match config {
            CardTerminalConfig::SumUpSolo(solo) => CardTerminalConfig::SumUpSolo(SumUpSoloConfig {
                reader_id: Some(reader.id.clone()),
                reader_name: reader.name.clone(),
                ..solo.clone()
            }),
            other => other.clone(),
        }
    }

    /// The terminal to talk to, or why there is none.
    pub fn open(config: &CardTerminalConfig, base_url: &str) -> Result<Terminal, AppError> {
        match config {
            CardTerminalConfig::None | CardTerminalConfig::Unknown => Err(AppError::Validation(
                "Es ist kein Kartenterminal eingerichtet (Einstellungen → System)".into(),
            )),
            CardTerminalConfig::SumUpSolo(solo) => {
                if solo.merchant_code.is_empty() {
                    return Err(AppError::Validation("Bitte zuerst den Händlercode eingeben".into()));
                }
                let Some(stored) = &solo.api_key else {
                    return Err(AppError::Validation("Bitte zuerst den Schlüssel von SumUp eingeben".into()));
                };
                let key = secret::unprotect(stored)?;
                Ok(Terminal::SumUpSolo(SumUpSolo::new(base_url, &solo.merchant_code, &key, solo.reader_id.as_deref())))
            }
        }
    }

    /// For the real provider.
    pub fn open_live(config: &CardTerminalConfig) -> Result<Terminal, AppError> {
        Self::open(config, sumup::BASE_URL)
    }

    pub fn offers(config: &CardTerminalConfig) -> Option<TerminalOffer> {
        match config {
            CardTerminalConfig::None | CardTerminalConfig::Unknown => None,
            CardTerminalConfig::SumUpSolo(_) => Some(SumUpSolo::OFFERS),
        }
    }

    /// Whether the checkout can start a card payment on the terminal.
    pub fn is_ready(config: &CardTerminalConfig) -> bool {
        match config {
            CardTerminalConfig::None | CardTerminalConfig::Unknown => false,
            CardTerminalConfig::SumUpSolo(solo) => solo.api_key.is_some() && solo.reader_id.is_some(),
        }
    }

    /// What to do about the payment started earlier for the same sale, now
    /// that SumUp says how it ended: its result (to book the sale, not to
    /// charge again), an error, or `None` if nothing was charged and a new one may start.
    pub fn resume(
        earlier: &PendingCardPayment,
        amount_cents: i64,
        payment: &CardPayment,
    ) -> Result<Option<StartedCardPayment>, AppError> {
        let same_amount = earlier.amount_cents == amount_cents;
        let (what, started) = match payment.status {
            CardPaymentStatus::Failed | CardPaymentStatus::Cancelled => return Ok(None),
            CardPaymentStatus::Successful => ("bereits bezahlt", true),
            CardPaymentStatus::Pending => ("noch offen", false),
        };
        if !same_amount {
            return Err(AppError::Validation(format!(
                "Für diesen Verkauf ist eine Kartenzahlung über CHF {:.2} {what}, der Betrag ist jetzt ein anderer. \
                 Bitte den Verkauf wieder auf diesen Betrag bringen, oder die Zahlung im SumUp-Konto prüfen und \
                 unter Einstellungen → System → Kartenterminal als erledigt entfernen",
                earlier.amount_cents as f64 / 100.0
            )));
        }
        Ok(Some(StartedCardPayment {
            payment_id: earlier.payment_id.clone(),
            payment_ref: payment.payment_ref.clone(),
            already_paid: started,
            paid_with: payment.paid_with,
        }))
    }

    pub fn check_pairing_code(code: &str) -> Result<String, AppError> {
        let code = code.trim().to_ascii_uppercase();
        if !(8..=9).contains(&code.len()) || !code.chars().all(|c| c.is_ascii_alphanumeric()) {
            return Err(AppError::Validation("Der Code vom Terminal hat 8 oder 9 Zeichen".into()));
        }
        Ok(code)
    }
}

impl Terminal {
    pub async fn pair(&self, pairing_code: &str, name: &str) -> Result<TerminalReader, AppError> {
        match self {
            Terminal::SumUpSolo(terminal) => terminal.pair(pairing_code, name).await,
        }
    }

    pub async fn status(&self) -> Result<TerminalStatus, AppError> {
        match self {
            Terminal::SumUpSolo(terminal) => terminal.status().await,
        }
    }

    pub async fn start_payment(&self, amount_cents: i64) -> Result<String, AppError> {
        match self {
            Terminal::SumUpSolo(terminal) => terminal.start_payment(amount_cents).await,
        }
    }

    pub async fn payment(&self, payment_id: &str) -> Result<CardPayment, AppError> {
        match self {
            Terminal::SumUpSolo(terminal) => terminal.payment(payment_id).await,
        }
    }

    pub async fn refund(&self, payment_ref: &str, amount_cents: i64) -> Result<(), AppError> {
        match self {
            Terminal::SumUpSolo(terminal) => terminal.refund(payment_ref, amount_cents).await,
        }
    }

    pub async fn cancel_payment(&self) -> Result<(), AppError> {
        match self {
            Terminal::SumUpSolo(terminal) => terminal.cancel_payment().await,
        }
    }

    /// The payment of a phone's Tap to Pay, by what was sent along with it
    /// (`foreign_id`) or the code the SumUp app reported; none: SumUp doesn't know it (yet).
    pub async fn find_transaction(&self, foreign_id: &str, code: Option<&str>) -> Result<Option<FoundTransaction>, AppError> {
        match self {
            Terminal::SumUpSolo(terminal) => terminal.find_transaction(foreign_id, code).await,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(merchant: &str, key: Option<&str>) -> CardTerminalInput {
        CardTerminalInput::SumUpSolo { merchant_code: merchant.into(), api_key: key.map(Into::into), affiliate_key: None, app_id: None }
    }

    fn solo(config: &CardTerminalConfig) -> &SumUpSoloConfig {
        match config {
            CardTerminalConfig::SumUpSolo(solo) => solo,
            _ => panic!("not SumUp"),
        }
    }

    #[test]
    fn settings_never_carry_the_key() {
        let config = CardTerminalService::apply(&CardTerminalConfig::None, input(" MC1 ", Some("sup_sk_geheim"))).unwrap();
        assert_eq!(solo(&config).merchant_code, "MC1");
        let shown = serde_json::to_string(&CardTerminalService::settings(&config, &[])).unwrap();
        assert!(!shown.contains("geheim") && shown.contains(r#""apiKeySet":true"#) && shown.contains(r#""provider":"sumUpSolo""#), "{shown}");
        // In the config file it is encrypted as well.
        if cfg!(windows) {
            assert!(!serde_json::to_string(&config).unwrap().contains("geheim"));
        }
    }

    #[cfg(windows)]
    #[test]
    fn saving_without_a_key_keeps_it_and_another_merchant_loses_the_pairing() {
        let first = CardTerminalService::apply(&CardTerminalConfig::None, input("MC1", Some("key"))).unwrap();
        let paired = CardTerminalService::with_reader(&first, &TerminalReader { id: "rdr_1".into(), name: "Kasse".into() });
        assert!(CardTerminalService::is_ready(&paired));

        let same = CardTerminalService::apply(&paired, input("MC1", None)).unwrap();
        assert_eq!(solo(&same).api_key, solo(&paired).api_key);
        assert_eq!(solo(&same).reader_id.as_deref(), Some("rdr_1"));

        let other = CardTerminalService::apply(&paired, input("MC2", None)).unwrap();
        assert_eq!(solo(&other).api_key, solo(&paired).api_key);
        assert_eq!(solo(&other).reader_id, None);
        assert!(!CardTerminalService::is_ready(&other));

        assert!(matches!(CardTerminalService::apply(&paired, CardTerminalInput::None).unwrap(), CardTerminalConfig::None));
    }

    #[test]
    fn an_older_config_without_a_terminal_still_loads() {
        let config: crate::config::AppConfig = serde_json::from_str(r#"{"db_path":null,"receipt_paper_size":null}"#).unwrap();
        assert!(matches!(config.card_terminal, CardTerminalConfig::None));
        // One of a newer version, with a provider this one doesn't know: still loads.
        let newer: crate::config::AppConfig =
            serde_json::from_str(r#"{"db_path":"x.db","card_terminal":{"provider":"somethingNew","key":"k"}}"#).unwrap();
        assert!(matches!(newer.card_terminal, CardTerminalConfig::Unknown));
        assert_eq!(newer.db_path.as_deref(), Some("x.db"));
        assert!(!CardTerminalService::is_ready(&newer.card_terminal));
        let saved: CardTerminalConfig =
            serde_json::from_str(r#"{"provider":"sumUpSolo","merchantCode":"MC1"}"#).unwrap();
        assert_eq!(solo(&saved).merchant_code, "MC1");
    }

    #[test]
    fn an_earlier_payment_for_the_same_sale_is_resumed_never_charged_again() {
        let earlier = PendingCardPayment {
            reference: "sale-1".into(),
            label: "Verkauf".into(),
            payment_id: "co_1".into(),
            amount_cents: 4995,
            started_at: 0,
        };
        let state = |status| CardPayment {
            status,
            paid_with: Some(crate::features::card_terminal::model::PaidWith::Twint),
            payment_ref: Some("t-1".into()),
        };
        let paid = CardTerminalService::resume(&earlier, 4995, &state(CardPaymentStatus::Successful)).unwrap().unwrap();
        assert!(paid.already_paid && paid.payment_id == "co_1");
        assert!(paid.paid_with.is_some(), "how it was paid is kept for booking");
        assert_eq!(paid.payment_ref.as_deref(), Some("t-1"));
        let running = CardTerminalService::resume(&earlier, 4995, &state(CardPaymentStatus::Pending)).unwrap().unwrap();
        assert!(!running.already_paid && running.payment_id == "co_1");
        // Nothing was charged: a new payment may start.
        assert!(CardTerminalService::resume(&earlier, 4995, &state(CardPaymentStatus::Failed)).unwrap().is_none());
        assert!(CardTerminalService::resume(&earlier, 1000, &state(CardPaymentStatus::Cancelled)).unwrap().is_none());
        // Charged, but the sale changed: stop, a second charge would be wrong.
        let err = CardTerminalService::resume(&earlier, 5000, &state(CardPaymentStatus::Successful)).unwrap_err().to_string();
        assert!(err.contains("49.95") && err.contains("bereits bezahlt"), "{err}");
        assert!(CardTerminalService::resume(&earlier, 5000, &state(CardPaymentStatus::Pending)).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn switching_provider_keeps_the_access_to_refund_what_it_took() {
        let mut current = CardTerminalService::apply(&CardTerminalConfig::None, input("MC1", Some("key"))).unwrap();
        let mut others = Vec::new();

        // Away from SumUp: its access is kept aside, nothing is chosen.
        CardTerminalService::save(&mut current, &mut others, CardTerminalInput::None).unwrap();
        assert!(matches!(current, CardTerminalConfig::None));
        assert_eq!(others.len(), 1);
        // Refunds still know where to go, without a terminal.
        assert_eq!(CardTerminalService::refund_providers(&current, &others), vec!["sumUpSolo"]);
        assert!(CardTerminalService::access_for(&current, &others, "sumUpSolo").is_some());
        assert!(CardTerminalService::access_for(&current, &others, "other").is_none());
        let shown = CardTerminalService::settings(&current, &others);
        assert_eq!(shown.stored_terminals.len(), 1);

        // Back to SumUp: the kept access (key and merchant) is taken up again.
        CardTerminalService::save(&mut current, &mut others, input("MC1", None)).unwrap();
        assert!(others.is_empty());
        assert!(solo(&current).api_key.is_some());

        // Forgotten: no more refunds there.
        CardTerminalService::save(&mut current, &mut others, CardTerminalInput::None).unwrap();
        CardTerminalService::forget(&mut others, "sumUpSolo");
        assert!(CardTerminalService::refund_providers(&current, &others).is_empty());
    }

    #[test]
    fn the_terminal_says_what_it_offers() {
        assert_eq!(CardTerminalService::offers(&CardTerminalConfig::None), None);
        let solo = CardTerminalConfig::SumUpSolo(SumUpSoloConfig::default());
        assert_eq!(CardTerminalService::offers(&solo), Some(TerminalOffer::CardAndTwint));
    }

    #[test]
    fn pairing_codes_and_missing_setup_are_checked() {
        assert_eq!(CardTerminalService::check_pairing_code(" abcd1234 ").unwrap(), "ABCD1234");
        assert!(CardTerminalService::check_pairing_code("abc").is_err());
        assert!(CardTerminalService::check_pairing_code("ABCD 1234").is_err());
        assert!(CardTerminalService::apply(&CardTerminalConfig::None, input("MC 1", None)).is_err());
        assert!(CardTerminalService::open_live(&CardTerminalConfig::None).is_err());
        let no_key = CardTerminalService::apply(&CardTerminalConfig::None, input("MC1", None)).unwrap();
        assert!(CardTerminalService::open_live(&no_key).err().unwrap().to_string().contains("Schlüssel"));
    }
}
