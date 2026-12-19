//! This computer connected to a main till: its commands about the shared
//! data run there, and it hears what changed there.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::de::DeserializeOwned;
use serde_json::Value;
use tauri::{AppHandle, Emitter};

use crate::error::AppError;

use super::hub::{
    EVENT_DATA_CHANGED, EVENT_OPEN_SALE, EVENT_OPEN_SALE_CHANGED, EVENT_OPEN_SALE_CLOSED, EVENT_REMOTE_STATUS,
};
use super::model::{
    ClosedOpenSale, ComputerPaired, ComputerPairing, DeviceEvent, EventBatch, ReceivedOpenSale, RemoteCall, RemoteConfig, RemoteStatus,
};
use super::server::{APP_VERSION, VERSION_HEADER};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
/// Generous: a request may carry an invoice PDF.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
/// Longer than the main till holds a question for news open.
const EVENTS_TIMEOUT: Duration = Duration::from_secs(40);
const RETRY_DELAY: Duration = Duration::from_secs(3);

/// reqwest refuses to build a client without a crypto provider (see
/// Cargo.toml), even for plain http; the updater installs the same one.
pub fn ensure_crypto_provider() {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
}

fn http_client() -> reqwest::Client {
    ensure_crypto_provider();
    reqwest::Client::builder().connect_timeout(CONNECT_TIMEOUT).build().unwrap_or_default()
}

/// The main till's answer, or its error message.
async fn read_response<T: DeserializeOwned>(response: reqwest::Response) -> Result<T, (reqwest::StatusCode, String)> {
    let status = response.status();
    if status.is_success() {
        return response
            .json::<T>()
            .await
            .map_err(|err| (status, format!("Die Antwort der Hauptkasse ist nicht lesbar ({err})")));
    }
    let message = response
        .json::<Value>()
        .await
        .ok()
        .and_then(|body| body.get("error").and_then(Value::as_str).map(String::from))
        .unwrap_or_else(|| format!("Die Hauptkasse antwortet mit Fehler {status}"));
    Err((status, message))
}

fn unreachable(address: &str, err: &reqwest::Error) -> String {
    let reason = if err.is_timeout() { "keine Antwort".to_string() } else { "keine Verbindung".to_string() };
    format!(
        "Die Hauptkasse ({address}) ist nicht erreichbar ({reason}). Läuft sie mit eingeschalteter Freigabe, \
         und ist dieser Computer im gleichen Netzwerk?"
    )
}

/// Connects this computer with the code shown at the main till.
pub async fn pair(address: &str, code: &str, name: &str) -> Result<RemoteConfig, AppError> {
    let response = http_client()
        .post(format!("http://{address}/api/computer/pair"))
        .header(VERSION_HEADER, APP_VERSION)
        .timeout(REQUEST_TIMEOUT)
        .json(&ComputerPairing { code: code.to_string(), name: name.to_string() })
        .send()
        .await
        .map_err(|err| AppError::Remote(unreachable(address, &err)))?;
    let paired: ComputerPaired = read_response(response).await.map_err(|(_, message)| AppError::Remote(message))?;
    Ok(RemoteConfig {
        address: address.to_string(),
        token: paired.token,
        device_id: paired.device_id,
        main_name: paired.main_name,
    })
}

#[derive(Default)]
struct LinkState {
    online: bool,
    error: Option<String>,
    revoked: bool,
}

/// The link to the main till, if this computer is connected to one.
#[derive(Default)]
pub struct RemoteSlot(Mutex<Option<Arc<RemoteLink>>>);

impl RemoteSlot {
    pub fn get(&self) -> Option<Arc<RemoteLink>> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone()
    }

    /// Replaces the link; the previous one stops asking for news.
    pub fn set(&self, link: Option<Arc<RemoteLink>>) {
        let old = std::mem::replace(&mut *self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner()), link);
        if let Some(old) = old {
            old.stop();
        }
    }
}

pub struct RemoteLink {
    config: RemoteConfig,
    app: AppHandle,
    http: reqwest::Client,
    state: Mutex<LinkState>,
    poller: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
}

impl RemoteLink {
    pub fn new(app: AppHandle, config: RemoteConfig) -> Arc<Self> {
        Arc::new(Self {
            config,
            app,
            http: http_client(),
            // Assumed reachable until a request says otherwise.
            state: Mutex::new(LinkState { online: true, ..LinkState::default() }),
            poller: Mutex::new(None),
        })
    }

    pub fn status(&self) -> RemoteStatus {
        let state = self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        RemoteStatus {
            connected: true,
            online: state.online,
            address: Some(self.config.address.clone()),
            main_name: Some(self.config.main_name.clone()),
            error: state.error.clone(),
            revoked: state.revoked,
        }
    }

    fn update(&self, change: impl FnOnce(&mut LinkState)) {
        let changed = {
            let mut state = self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            let before = (state.online, state.error.clone(), state.revoked);
            change(&mut state);
            before != (state.online, state.error.clone(), state.revoked)
        };
        if changed {
            let _ = self.app.emit(EVENT_REMOTE_STATUS, self.status());
        }
    }

    fn reached(&self) {
        self.update(|state| {
            state.online = true;
            state.error = None;
        });
    }

    /// Turns a failed request into the error shown, and notes what it says about the connection.
    fn failed(&self, failure: Result<(reqwest::StatusCode, String), reqwest::Error>) -> AppError {
        let message = match failure {
            Ok((status, message)) => {
                if status == reqwest::StatusCode::UNAUTHORIZED {
                    self.update(|state| {
                        state.revoked = true;
                        state.error = Some(message.clone());
                    });
                } else if status == reqwest::StatusCode::CONFLICT {
                    // Another version: nothing works until both are updated.
                    self.update(|state| state.error = Some(message.clone()));
                } else {
                    self.reached();
                }
                message
            }
            Err(err) => {
                let message = unreachable(&self.config.address, &err);
                self.update(|state| {
                    state.online = false;
                    state.error = Some(message.clone());
                });
                message
            }
        };
        AppError::Remote(message)
    }

    /// Runs `command` on the main till.
    pub async fn call_value(&self, command: &str, args: Value) -> Result<Value, AppError> {
        let response = self
            .http
            .post(format!("http://{}/api/computer/rpc", self.config.address))
            .bearer_auth(&self.config.token)
            .header(VERSION_HEADER, APP_VERSION)
            .timeout(REQUEST_TIMEOUT)
            .json(&RemoteCall { command: command.to_string(), args })
            .send()
            .await
            .map_err(|err| self.failed(Err(err)))?;
        let value = read_response::<Value>(response).await.map_err(|failure| self.failed(Ok(failure)))?;
        self.reached();
        Ok(value)
    }

    pub async fn call<T: DeserializeOwned>(&self, command: &str, args: Value) -> Result<T, AppError> {
        let value = self.call_value(command, args).await?;
        serde_json::from_value(value).map_err(|err| AppError::Remote(format!("Antwort nicht lesbar: {err}")))
    }

    /// Tells the main till this computer leaves; it may not be reachable any more.
    pub async fn leave(&self) {
        let _ = self
            .http
            .post(format!("http://{}/api/computer/leave", self.config.address))
            .bearer_auth(&self.config.token)
            .header(VERSION_HEADER, APP_VERSION)
            .timeout(CONNECT_TIMEOUT)
            .send()
            .await;
    }

    async fn next_events(&self, epoch: &str, after: Option<u64>) -> Result<EventBatch, AppError> {
        let mut url = format!("http://{}/api/computer/events?epoch={epoch}", self.config.address);
        if let Some(after) = after {
            url.push_str(&format!("&after={after}"));
        }
        let response = self
            .http
            .get(url)
            .bearer_auth(&self.config.token)
            .header(VERSION_HEADER, APP_VERSION)
            .timeout(EVENTS_TIMEOUT)
            .send()
            .await
            .map_err(|err| self.failed(Err(err)))?;
        let batch = read_response::<EventBatch>(response).await.map_err(|failure| self.failed(Ok(failure)))?;
        self.reached();
        Ok(batch)
    }

    /// Keeps asking the main till for news and passes it on to the frontend.
    pub fn start(self: &Arc<Self>) {
        let link = Arc::clone(self);
        let task = tauri::async_runtime::spawn(async move {
            let mut epoch = String::new();
            let mut seq: Option<u64> = None;
            let mut was_offline = false;
            loop {
                match link.next_events(&epoch, seq).await {
                    Ok(batch) => {
                        let mut reload = batch.resync || was_offline;
                        for event in batch.events {
                            match event.event {
                                DeviceEvent::DataChanged => reload = true,
                                DeviceEvent::OpenSale { from, sale } => {
                                    let _ = link.app.emit(EVENT_OPEN_SALE, ReceivedOpenSale { from, sale });
                                }
                                DeviceEvent::OpenSaleChanged { origin, sale } => {
                                    if origin != link.config.device_id {
                                        let _ = link.app.emit(EVENT_OPEN_SALE_CHANGED, sale);
                                    }
                                }
                                // One this computer closed itself is gone here already.
                                DeviceEvent::OpenSaleClosed { id, by, origin } => {
                                    if origin != link.config.device_id {
                                        let _ = link.app.emit(EVENT_OPEN_SALE_CLOSED, ClosedOpenSale { id, by });
                                    }
                                }
                            }
                        }
                        if reload {
                            let _ = link.app.emit(EVENT_DATA_CHANGED, ());
                        }
                        was_offline = false;
                        epoch = batch.epoch;
                        seq = Some(batch.seq);
                    }
                    Err(_) => {
                        if link.status().revoked {
                            break;
                        }
                        was_offline = true;
                        tokio::time::sleep(RETRY_DELAY).await;
                    }
                }
            }
        });
        *self.poller.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(task);
    }

    pub fn stop(&self) {
        if let Some(task) = self.poller.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).take() {
            task.abort();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A connected computer connects at startup, before the updater has
    /// installed the crypto provider: building the client must not fail then.
    /// (The provider is shared by the whole test run, other tests may have
    /// installed it already.)
    #[test]
    fn the_client_builds_before_the_updater_ran() {
        let _ = http_client();
        assert!(rustls::crypto::CryptoProvider::get_default().is_some());
    }
}
