//! Devices on the local network working with this computer's data: phones
//! that scan articles and send a sale to a till, and other computers that
//! work on the data of this one, the main till, instead of their own.

pub mod client;
pub mod commands;
pub mod display;
pub mod hub;
pub mod model;
pub mod network;
pub mod phone;
pub mod rpc;
pub mod server;
pub mod sharing;

use tauri::{AppHandle, Manager};

use crate::config::AppConfig;

use client::{RemoteLink, RemoteSlot};
use hub::DeviceHub;

/// Sets up the device connections at startup: the link to the main till
/// this computer is connected to, or the sharing that was on.
pub fn init(app: &AppHandle, config: &AppConfig) {
    app.manage(DeviceHub::new(config.sharing.clone()));
    let slot = RemoteSlot::default();
    if let Some(remote) = config.remote.clone() {
        let link = RemoteLink::new(app.clone(), remote);
        link.start();
        slot.set(Some(link));
    }
    app.manage(slot);
    let app = app.clone();
    tauri::async_runtime::spawn(async move { sharing::resume(&app).await });
}

/// Passes the open sale `id` as stored now on to the other tills, after
/// the till `origin` opened or changed it.
pub async fn share_open_sale(app: &AppHandle, id: &str, origin: String) {
    let sale = {
        let state = app.state::<crate::state::AppState>();
        let Ok(pool) = state.pool().await else { return };
        crate::features::open_sale::service::OpenSaleService::get(&pool, id).await
    };
    if let Ok(Some(sale)) = sale {
        hub::hub(app).open_sale_changed(app, model::open_sale_snapshot(&sale), origin);
    }
}

/// The main till this computer is connected to, if any.
pub fn remote_link(app: &AppHandle) -> Option<std::sync::Arc<RemoteLink>> {
    app.try_state::<RemoteSlot>().and_then(|slot| slot.get())
}
