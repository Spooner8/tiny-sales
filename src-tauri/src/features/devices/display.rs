//! Customer displays: a tablet showing the customer the sale of one till.
//! The till describes what to show (its frontend knows the sale); the main
//! till keeps the latest per till and passes it on to that till's displays.

use tauri::{AppHandle, Manager};

use crate::error::AppError;
use crate::features::company_profile::service::CompanyProfileService;
use crate::state::AppState;

use super::hub::hub;
use super::model::{DisplayLink, DisplayPairing, DisplaySession, PairedDevice, MAIN_TILL_ID};
use super::network;
use super::sharing::computer_name;

/// Largest display state a till may send, against mistakes.
const MAX_STATE_BYTES: usize = 256 * 1024;

/// The name of a till as the display shows it: the main till's computer name
/// or the name of the connected computer.
pub fn till_name(app: &AppHandle, till_id: &str) -> String {
    if till_id == MAIN_TILL_ID {
        computer_name()
    } else {
        hub(app).device_name(till_id).unwrap_or_else(|| "Kasse".into())
    }
}

/// A one-time link for a customer display of the till `till_id`.
pub async fn pairing(app: &AppHandle, till_id: &str) -> Result<DisplayPairing, AppError> {
    let hub = hub(app);
    let sharing = hub.sharing();
    if !sharing.enabled || hub.server.lock().await.is_none() {
        return Err(AppError::Validation(
            "Zuerst an der Hauptkasse die Freigabe starten (Einstellungen → Geräte)".into(),
        ));
    }
    let (secret, expires_at) = hub.new_display_code(till_id);
    let links = network::local_addresses()
        .into_iter()
        .map(|(adapter, ip)| DisplayLink {
            url: format!("http://{ip}:{}/display#pair={secret}", sharing.port),
            adapter,
            ip: ip.to_string(),
        })
        .collect();
    Ok(DisplayPairing { links, expires_at })
}

/// What the till `till_id` shows its customer now.
pub fn publish(app: &AppHandle, till_id: &str, state: serde_json::Value) -> Result<(), AppError> {
    if serde_json::to_vec(&state).map_or(0, |bytes| bytes.len()) > MAX_STATE_BYTES {
        return Err(AppError::Validation("Die Anzeige für das Kundendisplay ist zu gross".into()));
    }
    hub(app).set_display_state(till_id, state);
    Ok(())
}

pub async fn session(app: &AppHandle, device: &PairedDevice) -> Result<DisplaySession, AppError> {
    let state = app.state::<AppState>();
    let profile = CompanyProfileService::get(&*state.pool().await?).await?;
    // The checkout's thank-you line, as on its receipts.
    let informal = profile.checkout_address_form == "informal";
    let thanks = if informal && !profile.receipt_thanks_informal.is_empty() {
        profile.receipt_thanks_informal
    } else {
        profile.receipt_thanks
    };
    Ok(DisplaySession {
        shop_name: if profile.name.trim().is_empty() { "Tiny Sales".into() } else { profile.name },
        // The display's own image, so that it can suit the display's background.
        logo: profile.display_logo.or(profile.logo),
        till_name: till_name(app, device.till_id.as_deref().unwrap_or(MAIN_TILL_ID)),
        thanks,
    })
}
