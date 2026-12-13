use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::config;
use crate::error::AppError;

use super::client::{self, RemoteLink, RemoteSlot};
use super::hub::hub;
use super::model::{ComputerCode, DisplayPairing, RemoteStatus, SharingStatus, DEFAULT_PORT, MAIN_TILL_ID};
use super::{display, network, remote_link, share_open_sale, sharing};

// ----- This computer as the main till -----

#[tauri::command]
pub async fn get_sharing_status(app: AppHandle) -> Result<SharingStatus, AppError> {
    Ok(sharing::status(&app).await)
}

/// Lets phones and computers connect; it stays on across restarts until stopped.
#[tauri::command]
pub async fn start_sharing(app: AppHandle) -> Result<SharingStatus, AppError> {
    sharing::start(&app).await?;
    Ok(sharing::status(&app).await)
}

/// Stops the sharing and disconnects every device.
#[tauri::command]
pub async fn stop_sharing(app: AppHandle) -> Result<SharingStatus, AppError> {
    sharing::stop(&app).await?;
    Ok(sharing::status(&app).await)
}

#[tauri::command]
pub async fn disconnect_device(app: AppHandle, id: String) -> Result<(), AppError> {
    let hub = hub(&app);
    if hub.disconnect(&id) {
        hub.persist(&app)?;
        hub.status_changed(&app);
    }
    Ok(())
}

/// A code to type in on another computer; valid for a few minutes and once.
#[tauri::command]
pub async fn new_computer_code(app: AppHandle) -> Result<ComputerCode, AppError> {
    let hub = hub(&app);
    if !hub.sharing().enabled {
        return Err(AppError::Validation("Zuerst die Freigabe starten".into()));
    }
    let code = hub.new_computer_code();
    hub.status_changed(&app);
    Ok(code)
}

/// A new QR code for phones: the shown one no longer connects (e.g. after a
/// photo of it went around); connected phones stay connected.
#[tauri::command]
pub async fn renew_phone_code(app: AppHandle) -> Result<(), AppError> {
    let hub = hub(&app);
    hub.renew_phone_secret();
    hub.persist(&app)?;
    hub.status_changed(&app);
    Ok(())
}

/// Something changed in this computer's own window: connected computers
/// reload (`data_changed`), drop the tab of an open sale completed or
/// cancelled here (`closed_open_sale_id`) or show one opened or changed
/// here (`changed_open_sale_id`).
#[tauri::command]
pub async fn announce_change(
    app: AppHandle,
    data_changed: bool,
    closed_open_sale_id: Option<String>,
    changed_open_sale_id: Option<String>,
) -> Result<(), AppError> {
    if let Some(id) = closed_open_sale_id {
        hub(&app).open_sale_closed(&app, id, sharing::computer_name(), MAIN_TILL_ID.into());
    }
    // Read back from the database only if a computer is there to show it.
    if let Some(id) = changed_open_sale_id.filter(|_| hub(&app).has_computers()) {
        share_open_sale(&app, &id, MAIN_TILL_ID.into()).await;
    }
    if data_changed {
        hub(&app).announce_change();
    }
    Ok(())
}

// ----- Customer display of this till -----

/// A one-time link connecting a customer display to this till. On a computer
/// connected to a main till, the frontend sends this to the main till, which
/// binds the display to that computer instead (see server.rs).
#[tauri::command]
pub async fn customer_display_pairing(app: AppHandle) -> Result<DisplayPairing, AppError> {
    display::pairing(&app, MAIN_TILL_ID).await
}

/// What this till shows its customer now (described by the frontend).
#[tauri::command]
pub async fn publish_customer_display(app: AppHandle, display: Value) -> Result<(), AppError> {
    display::publish(&app, MAIN_TILL_ID, display)
}

// ----- This computer connected to a main till -----

#[tauri::command]
pub async fn get_remote_status(app: AppHandle) -> Result<RemoteStatus, AppError> {
    Ok(remote_link(&app).map_or(
        RemoteStatus { connected: false, online: false, address: None, main_name: None, error: None, revoked: false },
        |link| link.status(),
    ))
}

/// Connects this computer to the main till at `address` with the code shown
/// there; from then on it works on the main till's data. The frontend reloads.
#[tauri::command]
pub async fn connect_to_main(app: AppHandle, address: String, code: String, name: String) -> Result<(), AppError> {
    let hub = hub(&app);
    if hub.sharing().enabled {
        return Err(AppError::Validation(
            "Dieser Computer gibt selbst frei. Bitte zuerst die Freigabe beenden.".into(),
        ));
    }
    let address = network::normalize_address(&address, DEFAULT_PORT)
        .ok_or_else(|| AppError::Validation("Bitte die Adresse der Hauptkasse eingeben, z.B. 192.168.1.20".into()))?;
    let name = if name.trim().is_empty() { sharing::computer_name() } else { name.trim().to_string() };
    let remote = client::pair(&address, &code, &name).await?;
    config::update_config(&app, |config| config.remote = Some(remote.clone()))?;
    let link = RemoteLink::new(app.clone(), remote);
    link.start();
    app.state::<RemoteSlot>().set(Some(link));
    Ok(())
}

/// Ends the connection; this computer works on its own database again. The frontend reloads.
#[tauri::command]
pub async fn disconnect_from_main(app: AppHandle) -> Result<(), AppError> {
    if let Some(link) = remote_link(&app) {
        link.leave().await;
    }
    app.state::<RemoteSlot>().set(None);
    config::update_config(&app, |config| config.remote = None)?;
    Ok(())
}

/// Runs a command of the frontend on the main till.
#[tauri::command]
pub async fn remote_invoke(app: AppHandle, command: String, args: Option<Value>) -> Result<Value, AppError> {
    let link = remote_link(&app)
        .ok_or_else(|| AppError::Validation("Dieser Computer ist mit keiner Hauptkasse verbunden".into()))?;
    link.call_value(&command, args.unwrap_or(Value::Null)).await
}
