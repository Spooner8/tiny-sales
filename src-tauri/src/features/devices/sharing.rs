//! This computer as the main till: devices may connect while sharing is on.

use std::time::Duration;

use tauri::AppHandle;

use crate::error::AppError;

use super::hub::hub;
use super::model::{DeviceInfo, SharingStatus};
use super::{network, server};

/// How often expired devices are dropped and activity is saved.
const HOUSEKEEPING_INTERVAL: Duration = Duration::from_secs(60);

/// The name of this computer in Windows, e.g. "KASSE-1"; how phones and
/// connected computers name the main till.
pub fn computer_name() -> String {
    std::env::var("COMPUTERNAME").ok().filter(|name| !name.trim().is_empty()).unwrap_or_else(|| "Hauptkasse".into())
}

pub async fn status(app: &AppHandle) -> SharingStatus {
    let hub = hub(app);
    if hub.remove_expired() {
        let _ = hub.persist(app);
    }
    let sharing = hub.sharing();
    let running = hub.server.lock().await.is_some();
    SharingStatus {
        enabled: sharing.enabled,
        running,
        error: hub.server_error.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone(),
        computer_name: computer_name(),
        port: sharing.port,
        addresses: if running { network::network_addresses(sharing.port, &sharing.phone_secret) } else { Vec::new() },
        computer_code: hub.computer_code(),
        devices: sharing
            .devices
            .iter()
            .map(|device| DeviceInfo {
                id: device.id.clone(),
                kind: device.kind,
                name: device.name.clone(),
                paired_at: device.paired_at,
                last_active_at: device.last_active_at,
                expires_at: device.expires_at(),
                till_name: device.till_id.as_deref().map(|till| super::display::till_name(app, till)),
            })
            .collect(),
    }
}

/// Starts listening if sharing is on; an error is kept for the status.
async fn run_server(app: &AppHandle) {
    let hub = hub(app);
    let mut server = hub.server.lock().await;
    if server.is_some() {
        return;
    }
    let port = hub.sharing().port;
    let result = server::start(app.clone(), port).await;
    *hub.server_error.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) =
        result.as_ref().err().map(ToString::to_string);
    *server = result.ok();
}

pub async fn start(app: &AppHandle) -> Result<(), AppError> {
    let hub = hub(app);
    if super::remote_link(app).is_some() {
        return Err(AppError::Validation(
            "Dieser Computer ist mit einer Hauptkasse verbunden und kann darum nicht selbst freigeben".into(),
        ));
    }
    hub.set_enabled(true);
    hub.persist(app)?;
    run_server(app).await;
    hub.status_changed(app);
    Ok(())
}

/// Stops listening and disconnects every device.
pub async fn stop(app: &AppHandle) -> Result<(), AppError> {
    let hub = hub(app);
    if let Some(server) = hub.server.lock().await.take() {
        server.stop();
    }
    *hub.server_error.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
    hub.set_enabled(false);
    hub.persist(app)?;
    hub.status_changed(app);
    Ok(())
}

/// After a start of the app: sharing that was on goes on again, so the
/// devices connected before keep working.
pub async fn resume(app: &AppHandle) {
    // A computer connected to a main till doesn't share itself.
    let share = {
        let hub = hub(app);
        hub.sharing().enabled && super::remote_link(app).is_none()
    };
    if share {
        run_server(app).await;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(HOUSEKEEPING_INTERVAL).await;
            let hub = hub(&app);
            if hub.remove_expired() {
                let _ = hub.persist(&app);
                hub.status_changed(&app);
            } else {
                let _ = hub.persist_if_dirty(&app);
            }
        }
    });
}
