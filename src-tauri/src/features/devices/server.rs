//! The web server of the main till: the page and requests of phones, and the
//! requests of computers connected to it. Every request but connecting needs
//! the token the device got when it connected.

use std::time::Duration;

use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use tauri::AppHandle;

use crate::error::AppError;

use super::hub::{hub, PairingError};
use super::model::{
    ComputerPaired, ComputerPairing, DeviceKind, DisplayPairingInput, PairedDevice, PhonePayCheck, PhonePaired, PhonePairing, PhoneSale,
    RemoteCall,
};
use super::{display, phone, rpc};

/// Sent by connected computers; both must run the same version, as the
/// requests and answers change between versions.
pub const VERSION_HEADER: &str = "x-tiny-sales-version";
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// How long a connected computer's question for news is held open.
const EVENT_WAIT: Duration = Duration::from_secs(25);
/// Invoice PDFs travel in requests.
const MAX_BODY_BYTES: usize = 64 * 1024 * 1024;

pub struct RunningServer {
    task: tauri::async_runtime::JoinHandle<()>,
}

impl RunningServer {
    /// Stops at once, also cutting off requests in progress; computers
    /// waiting for news notice and retry.
    pub fn stop(self) {
        self.task.abort();
    }
}

pub async fn start(app: AppHandle, port: u16) -> Result<RunningServer, AppError> {
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await.map_err(|err| {
        AppError::Remote(format!(
            "Port {port} ist belegt oder gesperrt ({err}). Läuft Tiny Sales auf diesem Computer schon ein zweites Mal?"
        ))
    })?;
    let router = router(app);
    let task = tauri::async_runtime::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    Ok(RunningServer { task })
}

fn router(app: AppHandle) -> Router {
    Router::new()
        .route("/", get(phone_page))
        .route("/display", get(display_page))
        .route("/assets/{*path}", get(asset))
        .route("/favicon.png", get(favicon))
        .route("/api/phone/pair", post(pair_phone))
        .route("/api/phone/session", get(phone_session))
        .route("/api/phone/articles", get(phone_articles))
        .route("/api/phone/sales", post(phone_sale))
        .route("/api/phone/pay/prepare", post(phone_pay_prepare))
        .route("/api/phone/pay/check", post(phone_pay_check))
        .route("/api/display/pair", post(pair_display))
        .route("/api/display/session", get(display_session))
        .route("/api/display/state", get(display_state))
        .route("/api/computer/pair", post(pair_computer))
        .route("/api/computer/rpc", post(computer_rpc))
        .route("/api/computer/events", get(computer_events))
        .route("/api/computer/leave", post(computer_leave))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .with_state(app)
}

pub struct ApiError {
    status: StatusCode,
    message: String,
}

impl ApiError {
    fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self { status, message: message.into() }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.status, Json(serde_json::json!({ "error": self.message }))).into_response()
    }
}

impl From<AppError> for ApiError {
    fn from(err: AppError) -> Self {
        let status = match err {
            AppError::Validation(_) | AppError::Remote(_) | AppError::Conflict(_) => StatusCode::BAD_REQUEST,
            AppError::NotFound(_) => StatusCode::NOT_FOUND,
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        };
        Self::new(status, err.to_string())
    }
}

impl From<PairingError> for ApiError {
    fn from(err: PairingError) -> Self {
        match err {
            PairingError::Invalid => Self::new(
                StatusCode::FORBIDDEN,
                "Der Code ist falsch oder abgelaufen. Bitte den aktuellen Code der Hauptkasse verwenden.",
            ),
            PairingError::TooManyAttempts => Self::new(
                StatusCode::TOO_MANY_REQUESTS,
                "Zu viele falsche Versuche. Bitte in einigen Minuten nochmals versuchen.",
            ),
        }
    }
}

type ApiResult<T> = Result<Json<T>, ApiError>;

/// The device the request comes from, if it is (still) connected.
fn device(app: &AppHandle, headers: &HeaderMap, kind: DeviceKind) -> Result<PairedDevice, ApiError> {
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .unwrap_or("");
    hub(app).authenticate(token, kind).ok_or_else(|| {
        ApiError::new(
            StatusCode::UNAUTHORIZED,
            match kind {
                DeviceKind::Phone => {
                    "Die Verbindung ist abgelaufen oder wurde an der Kasse getrennt. Bitte den QR-Code an der Kasse neu scannen."
                }
                DeviceKind::Computer => "Die Hauptkasse hat die Verbindung getrennt.",
                DeviceKind::Display => {
                    "Die Verbindung wurde an der Kasse getrennt. Bitte an der Kasse unter «Kundendisplay» neu verbinden."
                }
            },
        )
    })
}

fn check_version(headers: &HeaderMap) -> Result<(), ApiError> {
    let version = headers.get(VERSION_HEADER).and_then(|value| value.to_str().ok()).unwrap_or("?");
    if version != APP_VERSION {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            format!(
                "Die Hauptkasse hat Version {APP_VERSION}, dieser Computer Version {version}. \
                 Bitte beide auf dieselbe Version aktualisieren."
            ),
        ));
    }
    Ok(())
}

// ----- The phone page -----

/// Built by Vite from `mobile.html` into the app's own files.
async fn phone_page(State(app): State<AppHandle>) -> Response {
    asset_response(&app, "mobile.html")
}

/// Built by Vite from `display.html`, like the phone page.
async fn display_page(State(app): State<AppHandle>) -> Response {
    asset_response(&app, "display.html")
}

async fn favicon(State(app): State<AppHandle>) -> Response {
    asset_response(&app, "favicon.png")
}

async fn asset(State(app): State<AppHandle>, Path(path): Path<String>) -> Response {
    asset_response(&app, &format!("assets/{path}"))
}

fn asset_response(app: &AppHandle, path: &str) -> Response {
    match app.asset_resolver().get(path.to_string()) {
        Some(asset) => {
            // Script and style files carry a hash in their name; the page itself must not be cached.
            let cache = if path.starts_with("assets/") { "public, max-age=31536000, immutable" } else { "no-cache" };
            ([(header::CONTENT_TYPE, asset.mime_type), (header::CACHE_CONTROL, cache.to_string())], asset.bytes)
                .into_response()
        }
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

// ----- Phones -----

async fn pair_phone(State(app): State<AppHandle>, Json(input): Json<PhonePairing>) -> ApiResult<PhonePaired> {
    let hub = hub(&app);
    let device = hub.pair_phone(&input.secret, &input.name)?;
    hub.persist(&app)?;
    hub.status_changed(&app);
    Ok(Json(PhonePaired { token: device.token }))
}

async fn phone_session(State(app): State<AppHandle>, headers: HeaderMap) -> Result<Response, ApiError> {
    let device = device(&app, &headers, DeviceKind::Phone)?;
    Ok(Json(phone::session(&app, &device).await?).into_response())
}

async fn phone_articles(State(app): State<AppHandle>, headers: HeaderMap) -> Result<Response, ApiError> {
    device(&app, &headers, DeviceKind::Phone)?;
    Ok(Json(phone::articles(&app).await?).into_response())
}

async fn phone_sale(
    State(app): State<AppHandle>,
    headers: HeaderMap,
    Json(input): Json<PhoneSale>,
) -> Result<Response, ApiError> {
    let device = device(&app, &headers, DeviceKind::Phone)?;
    Ok(Json(phone::send_sale(&app, &device, input).await?).into_response())
}

async fn phone_pay_prepare(
    State(app): State<AppHandle>,
    headers: HeaderMap,
    Json(input): Json<PhoneSale>,
) -> Result<Response, ApiError> {
    let device = device(&app, &headers, DeviceKind::Phone)?;
    Ok(Json(phone::prepare_card_payment(&app, &device, input).await?).into_response())
}

async fn phone_pay_check(
    State(app): State<AppHandle>,
    headers: HeaderMap,
    Json(input): Json<PhonePayCheck>,
) -> Result<Response, ApiError> {
    device(&app, &headers, DeviceKind::Phone)?;
    Ok(Json(phone::check_card_payment(&app, input).await?).into_response())
}

// ----- Computers -----

async fn pair_computer(
    State(app): State<AppHandle>,
    headers: HeaderMap,
    Json(input): Json<ComputerPairing>,
) -> ApiResult<ComputerPaired> {
    check_version(&headers)?;
    let hub = hub(&app);
    let device = hub.pair_computer(&input.code, &input.name)?;
    hub.persist(&app)?;
    hub.status_changed(&app);
    Ok(Json(ComputerPaired {
        token: device.token,
        device_id: device.id,
        main_name: super::sharing::computer_name(),
    }))
}

async fn computer_rpc(
    State(app): State<AppHandle>,
    headers: HeaderMap,
    Json(call): Json<RemoteCall>,
) -> Result<Json<serde_json::Value>, ApiError> {
    check_version(&headers)?;
    let device = device(&app, &headers, DeviceKind::Computer)?;
    let hub = hub(&app);
    hub.touch(&device.id);
    // What concerns the calling computer's own till: its customer display.
    match call.command.as_str() {
        "customer_display_pairing" => {
            let pairing = display::pairing(&app, &device.id).await?;
            return Ok(Json(serde_json::to_value(pairing).unwrap_or_default()));
        }
        "publish_customer_display" => {
            display::publish(&app, &device.id, call.args.get("display").cloned().unwrap_or_default())?;
            return Ok(Json(serde_json::Value::Null));
        }
        _ => {}
    }
    let closed = rpc::closed_open_sale(&call.command, &call.args);
    let changed = rpc::changed_open_sale(&call.command, &call.args);
    let value = rpc::dispatch(&app, &call.command, call.args).await?;
    if let Some(id) = closed {
        hub.open_sale_closed(&app, id, device.name.clone(), device.id.clone());
    }
    if let Some(id) = changed {
        super::share_open_sale(&app, &id, device.id.clone()).await;
    }
    if rpc::changes_data(&call.command) {
        hub.data_changed_remotely(&app);
    }
    Ok(Json(value))
}

#[derive(Deserialize)]
struct EventsQuery {
    #[serde(default)]
    epoch: String,
    after: Option<u64>,
}

/// Answers as soon as something happened after `after`, or after a while
/// with nothing: the connected computer asks again right away.
async fn computer_events(
    State(app): State<AppHandle>,
    headers: HeaderMap,
    Query(query): Query<EventsQuery>,
) -> Result<Response, ApiError> {
    check_version(&headers)?;
    device(&app, &headers, DeviceKind::Computer)?;
    let hub = hub(&app);
    let mut changes = hub.subscribe();
    let batch = hub.events_after(&query.epoch, query.after);
    if batch.resync || !batch.events.is_empty() || query.after.is_none() {
        return Ok(Json(batch).into_response());
    }
    let _ = tokio::time::timeout(EVENT_WAIT, changes.changed()).await;
    Ok(Json(hub.events_after(&query.epoch, query.after)).into_response())
}

/// A computer ending its connection itself.
async fn computer_leave(State(app): State<AppHandle>, headers: HeaderMap) -> Result<Response, ApiError> {
    let device = device(&app, &headers, DeviceKind::Computer)?;
    let hub = hub(&app);
    if hub.disconnect(&device.id) {
        hub.persist(&app)?;
        hub.status_changed(&app);
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

// ----- Customer displays -----

async fn pair_display(State(app): State<AppHandle>, Json(input): Json<DisplayPairingInput>) -> ApiResult<PhonePaired> {
    let hub = hub(&app);
    let device = hub.pair_display(&input.secret, &input.name)?;
    hub.persist(&app)?;
    hub.status_changed(&app);
    Ok(Json(PhonePaired { token: device.token }))
}

async fn display_session(State(app): State<AppHandle>, headers: HeaderMap) -> Result<Response, ApiError> {
    let device = device(&app, &headers, DeviceKind::Display)?;
    Ok(Json(display::session(&app, &device).await?).into_response())
}

#[derive(Deserialize)]
struct DisplayStateQuery {
    #[serde(default)]
    after: u64,
}

/// What the display's till shows now: at once if it changed after `after`,
/// otherwise as soon as it does, or after a while unchanged.
async fn display_state(
    State(app): State<AppHandle>,
    headers: HeaderMap,
    Query(query): Query<DisplayStateQuery>,
) -> Result<Response, ApiError> {
    let device = device(&app, &headers, DeviceKind::Display)?;
    let till_id = device.till_id.clone().unwrap_or_else(|| super::model::MAIN_TILL_ID.into());
    let hub = hub(&app);
    let mut changes = hub.subscribe_displays();
    let deadline = tokio::time::Instant::now() + EVENT_WAIT;
    loop {
        let update = hub.display_state(&till_id);
        // Also when the main till restarted and counts anew.
        if update.version != query.after {
            return Ok(Json(update).into_response());
        }
        if tokio::time::timeout_at(deadline, changes.changed()).await.is_err() {
            return Ok(Json(update).into_response());
        }
    }
}
