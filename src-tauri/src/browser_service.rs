use std::{
    collections::VecDeque,
    fs::{self, File, OpenOptions},
    io,
    net::{Ipv4Addr, SocketAddrV4, TcpListener},
    path::Path as FsPath,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

use futures_util::stream;
use hmac::{Hmac, Mac};
use poem::{
    get, handler,
    http::{header, StatusCode},
    listener::TcpAcceptor,
    post,
    web::{Data, Json, Path},
    Body, EndpointExt, Error, Request, Response, Result, Route, Server,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::Sha256;
use subtle::ConstantTimeEq;
use tauri::{AppHandle, Emitter, Listener, Manager, Url};
use tokio::sync::broadcast;
use uuid::Uuid;

const VIEW_DISCONNECT_GRACE: Duration = Duration::from_secs(4);
const TICKET_LIFETIME: Duration = Duration::from_secs(90);
const CONTROL_HEADER: &str = "x-workbench-proof";
const DESCRIPTOR_FILE: &str = "workbench-browser.json";
// The chart export command uses an array of bytes for files up to 20 MiB.
const MAX_INVOKE_BYTES: usize = 84 * 1024 * 1024;
const CSP: &str = "default-src 'self'; connect-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const FRONTEND_EVENTS: &[&str] = &[
    "alert-monitor-status",
    "alert-triggered",
    "market-authorization-changed",
    "market-stream-recovered",
    "market-stream-interrupted",
    "market-cache-error",
    "market-candle",
    "market-quote",
    "market-quote-subscription",
    "script-alert-monitor-changed",
    "script-alert-configuration-changed",
    "script-alert-monitor-status",
    "script-alert-triggered",
    "stock-screener-scan-progress",
    "watchlist-alert-triggered",
    "workspace-preferences-changed",
];

#[path = "browser_lifetime.rs"]
mod lifetime;
#[path = "browser_windows.rs"]
mod windows;

struct BrowserAccess {
    windows: Mutex<windows::Windows>,
    host: String,
    origin: String,
    tickets: Mutex<Vec<(String, Instant)>>,
    sessions: Mutex<Vec<BrowserSession>>,
    owner: String,
    launch_challenges: Mutex<VecDeque<String>>,
}

struct BrowserSession {
    token: String,
    streams: usize,
}

impl BrowserAccess {
    fn new(host: String, owner: String) -> Self {
        Self {
            windows: Mutex::default(),
            origin: format!("http://{host}"),
            host,
            tickets: Mutex::new(Vec::new()),
            sessions: Mutex::new(Vec::new()),
            owner,
            launch_challenges: Mutex::new(VecDeque::new()),
        }
    }

    fn issue_ticket(&self) -> String {
        let ticket = Uuid::new_v4().simple().to_string();
        let mut tickets = self.tickets.lock().expect("browser ticket lock");
        let now = Instant::now();
        tickets.retain(|(_, expiry)| now < *expiry);
        if tickets.len() >= 16 {
            tickets.remove(0);
        }
        tickets.push((ticket.clone(), now + TICKET_LIFETIME));
        ticket
    }

    fn redeem(&self, presented: &str) -> bool {
        let mut tickets = self.tickets.lock().expect("browser ticket lock");
        let now = Instant::now();
        tickets.retain(|(_, expiry)| now < *expiry);
        if let Some(index) = tickets
            .iter()
            .position(|(expected, _)| equal_secret(expected, presented))
        {
            tickets.remove(index);
            return true;
        }
        false
    }

    fn validate_request(&self, request: &Request, post: bool) -> Result<()> {
        let host = request.header(header::HOST);
        let origin = request.header(header::ORIGIN);
        if host != Some(self.host.as_str())
            || (post && origin.is_none())
            || origin.is_some_and(|origin| origin != self.origin)
        {
            return Err(Error::from_status(StatusCode::FORBIDDEN));
        }
        Ok(())
    }

    fn create_session(&self) -> Result<String> {
        let mut sessions = self.sessions.lock().expect("browser session lock");
        if sessions.len() >= 32 {
            let index = sessions
                .iter()
                .position(|session| session.streams == 0)
                .ok_or_else(|| Error::from_status(StatusCode::TOO_MANY_REQUESTS))?;
            sessions.remove(index);
        }
        let token = Uuid::new_v4().simple().to_string();
        sessions.push(BrowserSession {
            token: token.clone(),
            streams: 0,
        });
        Ok(token)
    }

    fn authorize<'a>(&self, request: &'a Request, post: bool) -> Result<&'a str> {
        self.validate_request(request, post)?;
        let token = request
            .header(header::AUTHORIZATION)
            .and_then(|value| value.strip_prefix("Bearer "))
            .filter(|token| {
                self.sessions
                    .lock()
                    .expect("browser session lock")
                    .iter()
                    .any(|session| equal_secret(&session.token, token))
            });
        token.ok_or_else(|| Error::from_status(StatusCode::FORBIDDEN))
    }

    fn add_stream(&self, token: &str) -> Result<()> {
        let mut sessions = self.sessions.lock().expect("browser session lock");
        let session = sessions
            .iter_mut()
            .find(|session| session.token == token)
            .ok_or_else(|| Error::from_status(StatusCode::FORBIDDEN))?;
        session.streams += 1;
        Ok(())
    }

    fn remove_stream(&self, token: &str) -> bool {
        let mut sessions = self.sessions.lock().expect("browser session lock");
        let Some(session) = sessions.iter_mut().find(|session| session.token == token) else {
            return false;
        };
        session.streams -= 1;
        session.streams == 0
    }

    fn connected(&self, token: &str) -> bool {
        self.sessions
            .lock()
            .expect("browser session lock")
            .iter()
            .any(|session| session.token == token && session.streams > 0)
    }

    fn check_owner_request(&self, request: &Request, activation: &ActivationRequest) -> Result<()> {
        self.validate_request(request, false)?;
        let expected = activation_tag(
            &self.owner,
            "request",
            &activation.nonce,
            activation.mode.name(),
        );
        let authorized = request.header(header::ORIGIN).is_none()
            && activation.nonce.len() == 32
            && activation
                .nonce
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit())
            && request
                .header(CONTROL_HEADER)
                .is_some_and(|proof| equal_secret(&expected, proof));
        if !authorized {
            return Err(Error::from_status(StatusCode::FORBIDDEN));
        }
        let mut challenges = self
            .launch_challenges
            .lock()
            .expect("launch challenge lock");
        if challenges.contains(&activation.nonce) {
            return Err(Error::from_status(StatusCode::FORBIDDEN));
        }
        if challenges.len() == 128 {
            challenges.pop_front();
        }
        challenges.push_back(activation.nonce.clone());
        Ok(())
    }
}

fn equal_secret(expected: &str, presented: &str) -> bool {
    expected.as_bytes().ct_eq(presented.as_bytes()).into()
}

fn activation_tag(owner: &str, direction: &str, nonce: &str, value: &str) -> String {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(owner.as_bytes()).expect("HMAC accepts arbitrary key sizes");
    mac.update(format!("quant-workbench:{direction}:{nonce}:{value}").as_bytes());
    format!("{:x}", mac.finalize().into_bytes())
}

struct BrowserService {
    access: BrowserAccess,
    app: AppHandle,
    events: ServiceEvents,
    browser_active: BrowserActivity,
    lifetime: Arc<lifetime::Lifetime>,
    monitor_token: String,
    monitor_events: broadcast::Sender<String>,
    _lock: File,
}

#[derive(Clone)]
struct ServiceEvents {
    port: u16,
    sender: broadcast::Sender<ServiceEvent>,
}

#[derive(Clone)]
struct ServiceEvent {
    session: Option<String>,
    packet: String,
}

pub(crate) fn service_port(app: &AppHandle) -> Option<u16> {
    app.try_state::<ServiceEvents>().map(|events| events.port)
}

pub(crate) fn emit_agent_event(app: &AppHandle, session: String, payload: impl Serialize) -> bool {
    emit_session_event(app, session, "workbench-agent-request", payload)
}

pub(crate) fn emit_session_event(
    app: &AppHandle,
    session: String,
    name: &'static str,
    payload: impl Serialize,
) -> bool {
    app.try_state::<ServiceEvents>().is_some_and(|events| {
        events
            .sender
            .send(ServiceEvent {
                session: Some(session),
                packet: json!({ "name": name, "payload": payload }).to_string(),
            })
            .is_ok()
    })
}

#[derive(Clone, Default)]
pub(crate) struct BrowserActivity(Arc<AtomicBool>);

impl BrowserActivity {
    pub(crate) fn active(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Startup {
    Desktop,
    Browser,
    Service,
    Stop,
}

impl Startup {
    fn name(self) -> &'static str {
        match self {
            Self::Desktop => "desktop",
            Self::Browser => "browser",
            Self::Service => "service",
            Self::Stop => "stop",
        }
    }
}

#[derive(Serialize, Deserialize)]
struct ServiceDescriptor {
    port: u16,
    owner: String,
}

impl ServiceDescriptor {
    fn endpoint(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ActivationRequest {
    mode: Startup,
    nonce: String,
}

#[derive(Serialize, Deserialize)]
struct Activation {
    ticket: Option<String>,
    proof: String,
}

fn save_descriptor(
    directory: &FsPath,
    descriptor: &ServiceDescriptor,
) -> Result<(), Box<dyn std::error::Error>> {
    let pending = tempfile::NamedTempFile::new_in(directory)?;
    serde_json::to_writer(pending.as_file(), descriptor)?;
    pending.persist(directory.join(DESCRIPTOR_FILE))?;
    Ok(())
}

async fn connect(
    directory: &FsPath,
    mode: Startup,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(2))
        .build()?;
    let deadline = Instant::now() + Duration::from_secs(5);
    let path = directory.join(DESCRIPTOR_FILE);
    while Instant::now() < deadline {
        if let Ok(bytes) = fs::read(&path) {
            if let Ok(descriptor) = serde_json::from_slice::<ServiceDescriptor>(&bytes) {
                let endpoint = descriptor.endpoint();
                let request = ActivationRequest {
                    mode,
                    nonce: Uuid::new_v4().simple().to_string(),
                };
                let proof =
                    activation_tag(&descriptor.owner, "request", &request.nonce, mode.name());
                if let Ok(response) = client
                    .post(format!("{endpoint}/_workbench/activate"))
                    .header(CONTROL_HEADER, proof)
                    .json(&request)
                    .send()
                    .await
                {
                    if response.status().is_success() {
                        let activation: Activation = response.json().await?;
                        let expected = activation_tag(
                            &descriptor.owner,
                            "response",
                            &request.nonce,
                            activation.ticket.as_deref().unwrap_or_default(),
                        );
                        if !equal_secret(&expected, &activation.proof) {
                            return Err(io::Error::other("本机服务身份验证失败。").into());
                        }
                        if let Some(ticket) = activation.ticket {
                            let mut url = Url::parse(&endpoint)?;
                            url.set_fragment(Some(&format!("workbench-session={ticket}")));
                            super::open_default_browser(&url)?;
                        }
                        return Ok(());
                    }
                }
            }
        }
        tokio::time::sleep(Duration::from_millis(70)).await;
    }
    Err(io::Error::other("无法验证正在运行的本机工作台服务。").into())
}

pub(crate) fn open_browser(app: &AppHandle) {
    let Ok(directory) = crate::platform::app_directory(app) else { return };
    tauri::async_runtime::spawn(async move {
        if let Err(error) = connect(&directory, Startup::Browser).await {
            eprintln!("无法打开本机工作台浏览器入口：{error}");
        }
    });
}

pub(crate) fn service_lock(directory: &FsPath) -> io::Result<File> {
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(directory.join("workbench-browser.lock"))
}

pub(crate) fn start_or_connect(
    app: &AppHandle,
    mode: Startup,
) -> Result<bool, Box<dyn std::error::Error>> {
    let directory = crate::platform::app_directory(app)?;
    crate::platform::private_directory(&directory)?;
    let lock = service_lock(&directory)?;
    match lock.try_lock() {
        Ok(()) => {}
        Err(std::fs::TryLockError::WouldBlock) => {
            tauri::async_runtime::block_on(connect(&directory, mode))
                .map_err(|error| io::Error::other(error.to_string()))?;
            return Ok(false);
        }
        Err(std::fs::TryLockError::Error(error)) => return Err(error.into()),
    }
    if mode == Startup::Stop {
        return Ok(false);
    }

    let listener = TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0))?;
    listener.set_nonblocking(true)?;
    let address = listener.local_addr()?;
    let descriptor = ServiceDescriptor {
        port: address.port(),
        owner: Uuid::new_v4().simple().to_string(),
    };
    let access = BrowserAccess::new(address.to_string(), descriptor.owner.clone());
    save_descriptor(&directory, &descriptor)?;

    crate::alert_notifications::setup(app);
    crate::alert_monitor::start(app.clone());
    app.manage(crate::script_alerts::ScriptAlertMonitor::default());

    let browser_active = BrowserActivity::default();
    browser_active
        .0
        .store(mode != Startup::Desktop, Ordering::Release);
    app.manage(browser_active.clone());

    let (sender, _) = broadcast::channel(256);
    let events = ServiceEvents {
        port: address.port(),
        sender,
    };
    app.manage(events.clone());
    let (monitor_events, _) = broadcast::channel(256);
    for &name in FRONTEND_EVENTS {
        let events = events.sender.clone();
        let monitor_events = monitor_events.clone();
        app.listen_any(name, move |event| {
            if let Ok(payload) = serde_json::from_str::<Value>(event.payload()) {
                let packet = json!({ "name": name, "payload": payload }).to_string();
                if matches!(
                    name,
                    "market-candle" | "market-stream-recovered" | "market-authorization-changed" | "script-alert-configuration-changed"
                ) {
                    let _ = monitor_events.send(packet.clone());
                }
                let _ = events.send(ServiceEvent {
                    session: None,
                    packet,
                });
            }
        });
    }

    let monitor_token = Uuid::new_v4().simple().to_string();
    let service = Arc::new(BrowserService {
        access,
        app: app.clone(),
        events,
        browser_active,
        lifetime: Arc::default(),
        monitor_token: monitor_token.clone(),
        monitor_events,
        _lock: lock,
    });
    tauri::async_runtime::spawn(lifetime::watch(service.clone()));
    let routes = Route::new()
        .at("/", get(app_index))
        .at("/assets/:file", get(frontend_asset))
        .at("/_workbench/activate", post(activate))
        .at("/_workbench/agent", post(agent))
        .at("/_workbench/monitor", post(monitor))
        .at("/_workbench/monitor/events", get(script_alert_event_stream))
        .at("/_workbench/session", post(exchange_ticket))
        .at("/_workbench/invoke", post(invoke))
        .at("/_workbench/events", get(events_stream))
        .data(service);
    let server_app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = async {
            Server::new_with_acceptor(TcpAcceptor::from_std(listener)?)
                .run(routes)
                .await
        }
        .await;
        if result.is_err() {
            eprintln!("本机工作台浏览器服务已中止。");
            server_app.exit(1);
        }
    });
    crate::research::start_alert_monitor(app, address.port(), monitor_token);
    if mode == Startup::Browser {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            if connect(&directory, Startup::Browser).await.is_err() {
                eprintln!("无法启动本机工作台浏览器入口。");
                app.exit(1);
            }
        });
    }
    Ok(true)
}

#[handler]
async fn activate(
    request: &Request,
    body: Body,
    Data(service): Data<&Arc<BrowserService>>,
) -> Result<Json<Activation>> {
    let activation: ActivationRequest = json_body(request, body, 256).await?;
    service.access.check_owner_request(request, &activation)?;
    let _opening = service.lifetime.opening()?;
    let ticket = match activation.mode {
        Startup::Desktop => {
            let (reply, result) = tokio::sync::oneshot::channel();
            let app = service.app.clone();
            service
                .app
                .run_on_main_thread(move || {
                    let _ = reply.send(crate::show_workbench_window(&app).is_ok());
                })
                .map_err(|_| Error::from_status(StatusCode::SERVICE_UNAVAILABLE))?;
            if result.await != Ok(true) {
                return Err(Error::from_status(StatusCode::SERVICE_UNAVAILABLE));
            }
            None
        }
        Startup::Browser => {
            service.browser_active.0.store(true, Ordering::Release);
            Some(service.access.issue_ticket())
        }
        Startup::Service => {
            service.browser_active.0.store(true, Ordering::Release);
            None
        }
        Startup::Stop => {
            let app = service.app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(50)).await;
                app.exit(0);
            });
            None
        }
    };
    let proof = activation_tag(
        &service.access.owner,
        "response",
        &activation.nonce,
        ticket.as_deref().unwrap_or_default(),
    );
    Ok(Json(Activation { ticket, proof }))
}

fn static_response(service: &BrowserService, path: &str, index: bool) -> Result<Response> {
    let asset = service
        .app
        .asset_resolver()
        .get(path.into())
        .ok_or_else(|| Error::from_status(StatusCode::NOT_FOUND))?;
    let mime = asset.mime_type;
    let body = if index {
        let html = String::from_utf8(asset.bytes)
            .map_err(|_| Error::from_status(StatusCode::INTERNAL_SERVER_ERROR))?;
        html.replacen("<head>", "<head><meta name=\"workbench-local-service\">", 1)
            .into_bytes()
    } else {
        asset.bytes
    };
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::CONTENT_SECURITY_POLICY, CSP)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::REFERRER_POLICY, "no-referrer")
        .body(body))
}

#[handler]
fn app_index(request: &Request, Data(service): Data<&Arc<BrowserService>>) -> Result<Response> {
    service.access.validate_request(request, false)?;
    static_response(service, "index.html", true)
}

#[handler]
fn frontend_asset(
    request: &Request,
    Path(file): Path<String>,
    Data(service): Data<&Arc<BrowserService>>,
) -> Result<Response> {
    service.access.validate_request(request, false)?;
    if file.is_empty()
        || file.starts_with('.')
        || !file
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte))
    {
        return Err(Error::from_status(StatusCode::NOT_FOUND));
    }
    static_response(service, &format!("assets/{file}"), false)
}

async fn json_body<T: serde::de::DeserializeOwned>(
    request: &Request,
    body: Body,
    limit: usize,
) -> Result<T> {
    if !request
        .header(header::CONTENT_TYPE)
        .is_some_and(|value| value == "application/json")
    {
        return Err(Error::from_status(StatusCode::UNSUPPORTED_MEDIA_TYPE));
    }
    let bytes = body.into_bytes_limit(limit).await?;
    serde_json::from_slice(&bytes).map_err(|_| Error::from_status(StatusCode::BAD_REQUEST))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SessionRequest {
    ticket: Option<String>,
}

#[handler]
async fn exchange_ticket(
    request: &Request,
    body: Body,
    Data(service): Data<&Arc<BrowserService>>,
) -> Result<Response> {
    service.access.validate_request(request, true)?;
    let SessionRequest { ticket } = json_body(request, body, 512).await?;
    match &ticket {
        Some(ticket) if !service.access.redeem(ticket) => {
            return Err(Error::from_status(StatusCode::FORBIDDEN));
        }
        Some(_) => {}
        None => {
            service.access.authorize(request, true)?;
        }
    }
    let _activity = service.lifetime.enter()?;
    let session = service.access.create_session()?;
    if let Some(ticket) = ticket {
        service.access.windows.lock().expect("browser window lock").redeemed(&ticket, &session);
    }
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CACHE_CONTROL, "no-store")
        .body(json!({ "session": session }).to_string()))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InvokeRequest {
    command: String,
    args: Map<String, Value>,
}

#[handler]
async fn invoke(
    request: &Request,
    body: Body,
    Data(service): Data<&Arc<BrowserService>>,
) -> Result<Json<Value>> {
    let owner = service.access.authorize(request, true)?;
    let _activity = service.lifetime.enter()?;
    let InvokeRequest { command, mut args } = json_body(request, body, MAX_INVOKE_BYTES).await?;
    if matches!(command.as_str(), "load_workspace_preferences" | "load_script_library") {
        args.remove("legacy");
        args.remove("legacyEntries");
    }
    let result = if matches!(command.as_str(), "register_workbench_screen" | "workbench_screen_status" | "reserve_workbench_screen") {
        windows::handle(service, owner, &command, &args).map_err(Value::String)
    } else if command == "create_browser_screen_ticket" {
        Ok(json!(service.access.issue_ticket()))
    } else if matches!(
        command.as_str(),
        "commit_script_alert_observations" | "read_script_alert_sample"
    ) {
        Err(Value::String("此操作由本机脚本提醒服务处理。".into()))
    } else if let Some(response) = crate::agent_control::browser_command(
        &service.app,
        owner,
        &command,
        &args,
        service.access.connected(owner),
    ) {
        response.map_err(Value::String)
    } else {
        crate::workbench_commands::dispatch(&service.app, &command, Some(owner), args).await
    };
    Ok(Json(match result {
        Ok(value) => json!({ "result": value }),
        Err(value) => json!({ "error": value }),
    }))
}

fn authorize_monitor(request: &Request, service: &BrowserService) -> Result<()> {
    service.access.validate_request(request, false)?;
    let authorized = request.header(header::ORIGIN).is_none()
        && request
            .header(header::AUTHORIZATION)
            .and_then(|value| value.strip_prefix("Bearer "))
            .is_some_and(|token| equal_secret(&service.monitor_token, token));
    if !authorized {
        return Err(Error::from_status(StatusCode::FORBIDDEN));
    }
    Ok(())
}

#[handler]
async fn monitor(
    request: &Request,
    body: Body,
    Data(service): Data<&Arc<BrowserService>>,
) -> Result<Json<Value>> {
    authorize_monitor(request, service)?;
    let InvokeRequest { command, mut args } = json_body(request, body, 2 * 1024 * 1024).await?;
    let result = match command.as_str() {
        "report_status" => {
            let status = serde_json::from_value(args.remove("status").unwrap_or(Value::Null))
                .map_err(|_| Error::from_status(StatusCode::BAD_REQUEST))?;
            service
                .app
                .state::<crate::script_alerts::ScriptAlertMonitor>()
                .update(&service.app, status);
            Ok(Value::Null)
        }
        "report_change" => {
            let _ = service.app.emit("script-alert-monitor-changed", ());
            Ok(Value::Null)
        }
        "configure_script_alert_stream" => {
            let selections = serde_json::from_value(args.remove("selections").unwrap_or(Value::Null))
                .map_err(|_| Error::from_status(StatusCode::BAD_REQUEST))?;
            crate::market::script_alerts::configure_script_alert_stream(
                service.app.clone(),
                service.app.state(),
                selections,
            )
            .await
            .map(|result| json!(result))
            .map_err(Value::String)
        }
        "list_script_alerts" | "read_script_alert_sample" | "commit_script_alert_observations" => {
            crate::workbench_commands::dispatch(&service.app, &command, None, args).await
        }
        _ => return Err(Error::from_status(StatusCode::FORBIDDEN)),
    };
    Ok(Json(match result {
        Ok(value) => json!({ "result": value }),
        Err(value) => json!({ "error": value }),
    }))
}

#[handler]
fn script_alert_event_stream(request: &Request, Data(service): Data<&Arc<BrowserService>>) -> Result<Response> {
    authorize_monitor(request, service)?;
    let events = stream::unfold(service.monitor_events.subscribe(), |mut reader| async move {
        let frame = match tokio::time::timeout(Duration::from_secs(2), reader.recv()).await {
            Ok(Ok(packet)) => format!("data: {packet}\n\n"),
            Err(_) => ": keepalive\n\n".into(),
            Ok(Err(broadcast::error::RecvError::Lagged(_))) => {
                "data: {\"name\":\"monitor-stream-gap\"}\n\n".into()
            }
            Ok(Err(broadcast::error::RecvError::Closed)) => return None,
        };
        Some((Ok::<_, io::Error>(frame.into_bytes()), reader))
    });
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, "text/event-stream")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from_bytes_stream(events)))
}

#[handler]
async fn agent(
    request: &Request,
    body: Body,
    Data(service): Data<&Arc<BrowserService>>,
) -> Result<Json<Value>> {
    service.access.validate_request(request, false)?;
    let control = service.app.state::<crate::agent_control::AgentControl>();
    let token = request
        .header(header::AUTHORIZATION)
        .and_then(|value| value.strip_prefix("Bearer "))
        .filter(|token| request.header(header::ORIGIN).is_none() && control.authorized(token))
        .ok_or_else(|| Error::from_status(StatusCode::FORBIDDEN))?;
    let _activity = service.lifetime.enter()?;
    let input = json_body(request, body, 1_000_000).await?;
    Ok(Json(
        crate::agent_control::receive(&service.app, token, input).await,
    ))
}

struct EventConnection {
    _activity: lifetime::Activity,
    service: Arc<BrowserService>,
    token: String,
    reader: broadcast::Receiver<ServiceEvent>,
}

impl Drop for EventConnection {
    fn drop(&mut self) {
        if self.service.access.remove_stream(&self.token) {
            self.service
                .app
                .state::<crate::agent_control::AgentControl>()
                .browser_disconnected(&self.token);
            let service = self.service.clone();
            let owner = self.token.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(VIEW_DISCONNECT_GRACE).await;
                crate::market::release_browser_view(
                    &service.app,
                    &service.app.state(),
                    &owner,
                    || !service.access.connected(&owner),
                )
                .await;
            });
        }
    }
}

#[handler]
fn events_stream(request: &Request, Data(service): Data<&Arc<BrowserService>>) -> Result<Response> {
    let token = service.access.authorize(request, false)?.to_owned();
    let activity = service.lifetime.enter()?;
    service.access.add_stream(&token)?;
    let connection = EventConnection {
        _activity: activity,
        token,
        service: Arc::clone(service),
        reader: service.events.sender.subscribe(),
    };
    let events = stream::unfold(connection, |mut connection| async move {
        let frame = match tokio::time::timeout(Duration::from_secs(2), connection.reader.recv())
            .await
        {
            Ok(Ok(event))
                if event
                    .session
                    .as_ref()
                    .is_none_or(|target| *target == connection.token) =>
            {
                format!("data: {}\n\n", event.packet)
            }
            Ok(Ok(_)) => ": keepalive\n\n".into(),
            Ok(Err(broadcast::error::RecvError::Closed)) => return None,
            Ok(Err(broadcast::error::RecvError::Lagged(_))) | Err(_) => ": keepalive\n\n".into(),
        };
        Some((Ok::<_, io::Error>(frame.into_bytes()), connection))
    });
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, "text/event-stream")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from_bytes_stream(events)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use poem::http::Method;

    const HOST: &str = "127.0.0.1:12345";

    #[test]
    fn browser_ticket_is_single_use_and_expires() {
        let access = BrowserAccess::new(HOST.into(), "owner".into());
        let ticket = access.issue_ticket();
        assert!(!access.redeem("wrong"));
        assert!(access.redeem(&ticket));
        assert!(!access.redeem(&ticket));
        access
            .tickets
            .lock()
            .unwrap()
            .push((ticket.clone(), Instant::now()));
        assert!(!access.redeem(&ticket));
    }

    #[test]
    fn browser_session_requires_local_host_origin_and_token() {
        let access = BrowserAccess::new(HOST.into(), "owner".into());
        let bearer = format!("Bearer {}", access.create_session().unwrap());
        let request = |host: &str, origin: Option<&str>, token: &str| {
            let mut builder = Request::builder()
                .method(Method::POST)
                .header(header::HOST, host)
                .header(header::AUTHORIZATION, token);
            if let Some(origin) = origin {
                builder = builder.header(header::ORIGIN, origin);
            }
            builder.finish()
        };
        assert!(access
            .authorize(&request(HOST, Some(&access.origin), &bearer), true)
            .is_ok());
        assert!(access
            .authorize(&request(HOST, Some("https://example.test"), &bearer), true)
            .is_err());
        assert!(access
            .authorize(
                &request("example.test", Some(&access.origin), &bearer),
                true
            )
            .is_err());
        assert!(access
            .authorize(&request(HOST, Some(&access.origin), ""), true)
            .is_err());
        assert!(access
            .authorize(&request(HOST, None, &bearer), true)
            .is_err());
        assert!(access
            .authorize(&request(HOST, None, &bearer), false)
            .is_ok());
    }

    #[test]
    fn launch_proofs_bind_the_action_and_reject_replay() {
        let access = BrowserAccess::new(HOST.into(), "fixture-owner".into());
        let mut activation = ActivationRequest {
            mode: Startup::Browser,
            nonce: Uuid::new_v4().simple().to_string(),
        };
        let proof = activation_tag("fixture-owner", "request", &activation.nonce, "browser");
        let request = Request::builder()
            .header(header::HOST, HOST)
            .header(CONTROL_HEADER, proof)
            .finish();
        activation.mode = Startup::Stop;
        assert!(access.check_owner_request(&request, &activation).is_err());
        activation.mode = Startup::Browser;
        assert!(access.check_owner_request(&request, &activation).is_ok());
        assert!(access.check_owner_request(&request, &activation).is_err());
    }
}
