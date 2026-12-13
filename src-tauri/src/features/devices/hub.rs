//! What this computer knows while it runs as the main till: the connected
//! devices, the codes to connect, and the events for connected computers.
//! (The link of a computer connected to a main till is `client::RemoteSlot`.)

use std::collections::{HashMap, VecDeque};
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::watch;

use crate::config;
use crate::error::AppError;

use super::model::{
    ClosedOpenSale, ComputerCode, DeviceEvent, DeviceKind, DisplayUpdate, EventBatch, OpenSaleSnapshot, PairedDevice,
    SequencedEvent, SharingConfig, COMPUTER_CODE_SECONDS, MAIN_TILL_ID,
};
use super::server::RunningServer;

/// Frontend events.
pub const EVENT_STATUS_CHANGED: &str = "devices:changed";
pub const EVENT_DATA_CHANGED: &str = "devices:data-changed";
pub const EVENT_OPEN_SALE: &str = "devices:open-sale";
pub const EVENT_OPEN_SALE_CLOSED: &str = "devices:open-sale-closed";
pub const EVENT_OPEN_SALE_CHANGED: &str = "devices:open-sale-changed";
pub const EVENT_REMOTE_STATUS: &str = "devices:remote-status";

/// Events kept for connected computers that were briefly away.
const KEPT_EVENTS: usize = 500;
/// Wrong codes tolerated within `FAILED_PAIRING_WINDOW` seconds before pairing is refused for a while.
const MAX_FAILED_PAIRINGS: usize = 10;
const FAILED_PAIRING_WINDOW: u64 = 10 * 60;

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// A hard-to-guess value: 122 random bits per UUID.
pub fn random_token(uuids: usize) -> String {
    (0..uuids).map(|_| uuid::Uuid::new_v4().simple().to_string()).collect()
}

/// Eight digits, typed in on the other computer.
fn random_computer_code() -> String {
    let number = uuid::Uuid::new_v4().as_u128() % 100_000_000;
    let digits = format!("{number:08}");
    format!("{} {}", &digits[..4], &digits[4..])
}

fn normalize_code(code: &str) -> String {
    code.chars().filter(char::is_ascii_digit).collect()
}

#[derive(Debug, PartialEq, Eq)]
pub enum PairingError {
    /// Wrong or expired code or secret.
    Invalid,
    TooManyAttempts,
}

struct HubState {
    /// Mirror of the config file's `sharing`, saved by `persist`.
    sharing: SharingConfig,
    /// `last_active_at` changed since the config was last saved.
    dirty: bool,
    computer_code: Option<ComputerCode>,
    failed_pairings: VecDeque<u64>,
    events: VecDeque<SequencedEvent>,
    /// Codes to connect a customer display, each to the till that asked for it.
    display_codes: Vec<DisplayCode>,
    /// What each till shows its customer now, with the number of its change.
    displays: HashMap<String, DisplayUpdate>,
}

struct DisplayCode {
    secret: String,
    till_id: String,
    expires_at: u64,
}

pub struct DeviceHub {
    state: Mutex<HubState>,
    /// Changes with every start of the app, so a connected computer notices
    /// that the main till restarted and its event numbers start anew.
    epoch: String,
    /// Number of the latest event; connected computers wait for it to change.
    seq: watch::Sender<u64>,
    /// Counts every change of a till's display state; displays wait for it.
    display_seq: watch::Sender<u64>,
    pub(super) server: tokio::sync::Mutex<Option<RunningServer>>,
    pub(super) server_error: Mutex<Option<String>>,
}

impl DeviceHub {
    pub fn new(sharing: SharingConfig) -> Self {
        Self {
            state: Mutex::new(HubState {
                sharing,
                dirty: false,
                computer_code: None,
                failed_pairings: VecDeque::new(),
                events: VecDeque::new(),
                display_codes: Vec::new(),
                displays: HashMap::new(),
            }),
            epoch: random_token(1),
            seq: watch::channel(0).0,
            display_seq: watch::channel(0).0,
            server: tokio::sync::Mutex::new(None),
            server_error: Mutex::new(None),
        }
    }

    fn lock(&self) -> MutexGuard<'_, HubState> {
        self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn sharing(&self) -> SharingConfig {
        self.lock().sharing.clone()
    }

    pub fn computer_code(&self) -> Option<ComputerCode> {
        let mut state = self.lock();
        if state.computer_code.as_ref().is_some_and(|code| code.expires_at <= now()) {
            state.computer_code = None;
        }
        state.computer_code.clone()
    }

    /// Saves the connected devices and the sharing switch in the config file.
    pub fn persist(&self, app: &AppHandle) -> Result<(), AppError> {
        let sharing = {
            let mut state = self.lock();
            state.dirty = false;
            state.sharing.clone()
        };
        config::update_config(app, |config| config.sharing = sharing)
    }

    /// Saves if a device was active since the last save; called now and then,
    /// so not every request of a computer writes the config file.
    pub fn persist_if_dirty(&self, app: &AppHandle) -> Result<(), AppError> {
        if self.lock().dirty { self.persist(app) } else { Ok(()) }
    }

    pub fn set_enabled(&self, enabled: bool) {
        let mut state = self.lock();
        state.sharing.enabled = enabled;
        if state.sharing.phone_secret.is_empty() {
            state.sharing.phone_secret = random_token(1);
        }
        if !enabled {
            // Ending the sharing disconnects every device and voids the codes.
            state.sharing.devices.clear();
            state.sharing.phone_secret = random_token(1);
            state.computer_code = None;
            state.display_codes.clear();
        }
    }

    /// Drops devices whose session ran out; true if there were any.
    pub fn remove_expired(&self) -> bool {
        let now = now();
        let mut state = self.lock();
        let before = state.sharing.devices.len();
        state.sharing.devices.retain(|device| !device.is_expired(now));
        before != state.sharing.devices.len()
    }

    /// The device sending `token`, if it is still connected as `kind`.
    pub fn authenticate(&self, token: &str, kind: DeviceKind) -> Option<PairedDevice> {
        if token.is_empty() {
            return None;
        }
        let now = now();
        self.lock()
            .sharing
            .devices
            .iter()
            .find(|device| device.token == token && device.kind == kind && !device.is_expired(now))
            .cloned()
    }

    /// The session of the device runs for another `SESSION_SECONDS` from now.
    pub fn touch(&self, device_id: &str) {
        let now = now();
        let mut state = self.lock();
        if let Some(device) = state.sharing.devices.iter_mut().find(|device| device.id == device_id) {
            device.last_active_at = now;
            state.dirty = true;
        }
    }

    #[cfg(test)]
    fn devices(&self) -> Vec<PairedDevice> {
        self.lock().sharing.devices.clone()
    }

    fn check_attempts(state: &mut HubState) -> Result<(), PairingError> {
        let now = now();
        while state.failed_pairings.front().is_some_and(|&at| at + FAILED_PAIRING_WINDOW <= now) {
            state.failed_pairings.pop_front();
        }
        if state.failed_pairings.len() >= MAX_FAILED_PAIRINGS {
            return Err(PairingError::TooManyAttempts);
        }
        Ok(())
    }

    fn add_device(state: &mut HubState, kind: DeviceKind, name: &str, till_id: Option<String>) -> PairedDevice {
        let now = now();
        let fallback = match kind {
            DeviceKind::Phone => "Handy",
            DeviceKind::Computer => "Computer",
            DeviceKind::Display => "Kundendisplay",
        };
        let name: String = name.trim().chars().take(40).collect();
        let device = PairedDevice {
            id: random_token(1),
            kind,
            name: if name.is_empty() { fallback.to_string() } else { name },
            token: random_token(2),
            paired_at: now,
            last_active_at: now,
            till_id,
        };
        state.sharing.devices.push(device.clone());
        device
    }

    /// Connects a phone that scanned the QR code with `secret`.
    pub fn pair_phone(&self, secret: &str, name: &str) -> Result<PairedDevice, PairingError> {
        let mut state = self.lock();
        Self::check_attempts(&mut state)?;
        if !state.sharing.enabled || state.sharing.phone_secret.is_empty() || secret != state.sharing.phone_secret {
            state.failed_pairings.push_back(now());
            return Err(PairingError::Invalid);
        }
        Ok(Self::add_device(&mut state, DeviceKind::Phone, name, None))
    }

    /// Connects a computer with the code shown here; each code works once.
    pub fn pair_computer(&self, code: &str, name: &str) -> Result<PairedDevice, PairingError> {
        let mut state = self.lock();
        Self::check_attempts(&mut state)?;
        let valid = state.computer_code.as_ref().is_some_and(|current| {
            current.expires_at > now() && normalize_code(&current.code) == normalize_code(code)
        });
        if !state.sharing.enabled || !valid {
            state.failed_pairings.push_back(now());
            return Err(PairingError::Invalid);
        }
        state.computer_code = None;
        Ok(Self::add_device(&mut state, DeviceKind::Computer, name, None))
    }

    /// A code for one customer display of the till `till_id`, valid for a few minutes.
    pub fn new_display_code(&self, till_id: &str) -> (String, u64) {
        let now = now();
        let secret = random_token(1);
        let expires_at = now + COMPUTER_CODE_SECONDS;
        let mut state = self.lock();
        state.display_codes.retain(|code| code.expires_at > now);
        state.display_codes.push(DisplayCode { secret: secret.clone(), till_id: till_id.to_string(), expires_at });
        (secret, expires_at)
    }

    /// Connects a customer display with a code; it belongs to the till that
    /// asked for the code from then on, and each code works once.
    pub fn pair_display(&self, secret: &str, name: &str) -> Result<PairedDevice, PairingError> {
        let now = now();
        let mut state = self.lock();
        Self::check_attempts(&mut state)?;
        state.display_codes.retain(|code| code.expires_at > now);
        let position = state.display_codes.iter().position(|code| code.secret == secret);
        let (Some(position), true) = (position, state.sharing.enabled) else {
            state.failed_pairings.push_back(now);
            return Err(PairingError::Invalid);
        };
        let code = state.display_codes.remove(position);
        Ok(Self::add_device(&mut state, DeviceKind::Display, name, Some(code.till_id)))
    }

    /// What the till `till_id` shows its customer now; displays waiting for it hear of it.
    pub fn set_display_state(&self, till_id: &str, display: serde_json::Value) {
        let changed = {
            let mut state = self.lock();
            let current = state.displays.get(till_id);
            if current.is_some_and(|current| current.state == display) {
                false
            } else {
                let version = current.map_or(1, |current| current.version + 1);
                state.displays.insert(till_id.to_string(), DisplayUpdate { version, state: display });
                true
            }
        };
        if changed {
            self.display_seq.send_modify(|seq| *seq += 1);
        }
    }

    /// What the till `till_id` shows now; nothing (version 0) before it said anything.
    pub fn display_state(&self, till_id: &str) -> DisplayUpdate {
        self.lock()
            .displays
            .get(till_id)
            .cloned()
            .unwrap_or(DisplayUpdate { version: 0, state: serde_json::Value::Null })
    }

    pub fn subscribe_displays(&self) -> watch::Receiver<u64> {
        self.display_seq.subscribe()
    }

    /// The name of a connected device, e.g. the computer a display belongs to.
    pub fn device_name(&self, id: &str) -> Option<String> {
        self.lock().sharing.devices.iter().find(|device| device.id == id).map(|device| device.name.clone())
    }

    pub fn new_computer_code(&self) -> ComputerCode {
        let code = ComputerCode { code: random_computer_code(), expires_at: now() + COMPUTER_CODE_SECONDS };
        self.lock().computer_code = Some(code.clone());
        code
    }

    /// A new QR code for phones; the old one no longer connects, connected phones stay.
    pub fn renew_phone_secret(&self) {
        self.lock().sharing.phone_secret = random_token(1);
    }

    /// True if the device was connected. The customer displays of a
    /// computer go with it: they belong to its till only.
    pub fn disconnect(&self, device_id: &str) -> bool {
        let mut state = self.lock();
        let before = state.sharing.devices.len();
        state
            .sharing
            .devices
            .retain(|device| device.id != device_id && device.till_id.as_deref() != Some(device_id));
        state.display_codes.retain(|code| code.till_id != device_id);
        before != state.sharing.devices.len()
    }

    /// Keeps `event` for the connected computers and wakes those waiting.
    pub fn record(&self, event: DeviceEvent) {
        let seq = {
            let mut state = self.lock();
            let seq = *self.seq.borrow() + 1;
            state.events.push_back(SequencedEvent { seq, event });
            while state.events.len() > KEPT_EVENTS {
                state.events.pop_front();
            }
            seq
        };
        self.seq.send_replace(seq);
    }

    /// A connected computer changed data: the other computers and this
    /// computer's own frontend reload.
    pub fn data_changed_remotely(&self, app: &AppHandle) {
        self.record(DeviceEvent::DataChanged);
        let _ = app.emit(EVENT_DATA_CHANGED, ());
    }

    /// An open sale was opened or changed at the till `origin`: connected
    /// computers show it as it is now, and this computer's frontend too
    /// unless it was this one.
    pub fn open_sale_changed(&self, app: &AppHandle, sale: OpenSaleSnapshot, origin: String) {
        if origin != MAIN_TILL_ID {
            let _ = app.emit(EVENT_OPEN_SALE_CHANGED, sale.clone());
        }
        self.record(DeviceEvent::OpenSaleChanged { origin, sale });
    }

    /// The till `by` closed an open sale: connected computers drop its tab,
    /// and this computer's frontend too unless it was this one (`origin`
    /// is `MAIN_TILL_ID`).
    pub fn open_sale_closed(&self, app: &AppHandle, id: String, by: String, origin: String) {
        if origin != MAIN_TILL_ID {
            let _ = app.emit(EVENT_OPEN_SALE_CLOSED, ClosedOpenSale { id: id.clone(), by: by.clone() });
        }
        self.record(DeviceEvent::OpenSaleClosed { id, by, origin });
    }

    pub fn has_computers(&self) -> bool {
        self.lock().sharing.devices.iter().any(|device| device.kind == DeviceKind::Computer)
    }

    /// Data changed on this computer, the main till: connected computers reload.
    pub fn announce_change(&self) {
        if self.has_computers() {
            self.record(DeviceEvent::DataChanged);
        }
    }

    /// What happened after event `after` of this run (`epoch`); without
    /// `after`, only where the events stand now.
    pub fn events_after(&self, epoch: &str, after: Option<u64>) -> EventBatch {
        let state = self.lock();
        let seq = *self.seq.borrow();
        let (events, resync) = match after {
            Some(after) if epoch == self.epoch => {
                // Away longer than the events kept.
                let missed = state.events.front().map_or(after < seq, |first| after + 1 < first.seq);
                (state.events.iter().filter(|event| event.seq > after).cloned().collect(), missed)
            }
            // The main till restarted since: everything may have changed.
            Some(_) => (Vec::new(), true),
            None => (Vec::new(), false),
        };
        EventBatch { epoch: self.epoch.clone(), seq, events, resync }
    }

    pub fn subscribe(&self) -> watch::Receiver<u64> {
        self.seq.subscribe()
    }

    pub fn status_changed(&self, app: &AppHandle) {
        let _ = app.emit(EVENT_STATUS_CHANGED, ());
    }
}

/// The hub of the running app.
pub fn hub(app: &AppHandle) -> tauri::State<'_, DeviceHub> {
    app.state::<DeviceHub>()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::devices::model::SESSION_SECONDS;

    fn enabled_hub() -> DeviceHub {
        let hub = DeviceHub::new(SharingConfig::default());
        hub.set_enabled(true);
        hub
    }

    #[test]
    fn phones_connect_with_the_secret_and_stay_for_a_session() {
        let hub = enabled_hub();
        let secret = hub.sharing().phone_secret;
        assert_eq!(hub.pair_phone("falsch", "Anna").unwrap_err(), PairingError::Invalid);
        let phone = hub.pair_phone(&secret, "  Anna  ").unwrap();
        assert_eq!(phone.name, "Anna");
        assert_eq!(phone.expires_at(), Some(phone.paired_at + SESSION_SECONDS));

        assert!(hub.authenticate(&phone.token, DeviceKind::Phone).is_some());
        // A phone's token doesn't open what computers may do.
        assert!(hub.authenticate(&phone.token, DeviceKind::Computer).is_none());

        // Expired: gone, also from the list.
        hub.lock().sharing.devices[0].last_active_at = now() - SESSION_SECONDS - 1;
        assert!(hub.authenticate(&phone.token, DeviceKind::Phone).is_none());
        assert!(hub.remove_expired());
        assert!(hub.devices().is_empty());
    }

    #[test]
    fn a_computer_code_works_once_and_wrong_codes_are_limited() {
        let hub = enabled_hub();
        let code = hub.new_computer_code();
        let computer = hub.pair_computer(&code.code.replace(' ', ""), "Kasse 2").unwrap();
        // A computer stays until disconnected, however long it was quiet.
        hub.lock().sharing.devices[0].last_active_at = 0;
        assert!(!hub.remove_expired());
        assert!(hub.authenticate(&computer.token, DeviceKind::Computer).is_some());

        assert_eq!(hub.pair_computer(&code.code, "Kasse 3").unwrap_err(), PairingError::Invalid);

        for _ in 0..MAX_FAILED_PAIRINGS - 1 {
            assert_eq!(hub.pair_computer("0000 0000", "x").unwrap_err(), PairingError::Invalid);
        }
        // Even the right code is refused after too many wrong ones.
        let code = hub.new_computer_code();
        assert_eq!(hub.pair_computer(&code.code, "x").unwrap_err(), PairingError::TooManyAttempts);
    }

    #[test]
    fn a_display_belongs_to_the_till_that_asked_for_its_code() {
        let hub = enabled_hub();
        let code = hub.new_computer_code();
        let computer = hub.pair_computer(&code.code, "Kasse 2").unwrap();

        let (secret, _) = hub.new_display_code(&computer.id);
        let display = hub.pair_display(&secret, "").unwrap();
        assert_eq!((display.name.as_str(), display.till_id.as_deref()), ("Kundendisplay", Some(computer.id.as_str())));
        assert_eq!(display.expires_at(), None);
        // Each code once.
        assert_eq!(hub.pair_display(&secret, "x").unwrap_err(), PairingError::Invalid);

        // Each till its own state; the same again is no change.
        hub.set_display_state(&computer.id, serde_json::json!({ "kind": "idle" }));
        hub.set_display_state(&computer.id, serde_json::json!({ "kind": "idle" }));
        hub.set_display_state(MAIN_TILL_ID, serde_json::json!({ "kind": "sale" }));
        assert_eq!(hub.display_state(&computer.id).version, 1);
        assert_eq!(hub.display_state(MAIN_TILL_ID).state["kind"], "sale");
        assert_eq!(hub.display_state("unknown").version, 0);

        // The till's displays go with it.
        assert!(hub.disconnect(&computer.id));
        assert!(hub.authenticate(&display.token, DeviceKind::Display).is_none());
    }

    #[test]
    fn ending_the_sharing_disconnects_everyone() {
        let hub = enabled_hub();
        let secret = hub.sharing().phone_secret;
        hub.pair_phone(&secret, "Anna").unwrap();
        hub.set_enabled(false);
        assert!(hub.devices().is_empty());
        hub.set_enabled(true);
        assert_eq!(hub.pair_phone(&secret, "Anna").unwrap_err(), PairingError::Invalid);
    }

    #[test]
    fn computers_get_the_events_they_missed() {
        let hub = enabled_hub();
        let start = hub.events_after("", None);
        assert_eq!((start.seq, start.events.len(), start.resync), (0, 0, false));
        for _ in 0..3 {
            hub.record(DeviceEvent::DataChanged);
        }
        let batch = hub.events_after(&start.epoch, Some(1));
        assert_eq!((batch.seq, batch.events.len(), batch.resync), (3, 2, false));
        // Another epoch: the main till restarted since.
        assert!(hub.events_after("vorher", Some(1)).resync);

        for _ in 0..KEPT_EVENTS {
            hub.record(DeviceEvent::DataChanged);
        }
        assert!(hub.events_after(&start.epoch, Some(1)).resync);
    }
}
