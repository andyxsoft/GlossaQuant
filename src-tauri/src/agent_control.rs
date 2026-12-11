use std::{
    fs,
    io::Write,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use subtle::ConstantTimeEq;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tokio::sync::oneshot;
use uuid::Uuid;

const MAX_RESPONSE_SIZE: usize = 1_900_000;
const OPERATION_TIMEOUT: Duration = Duration::from_secs(22);
static REQUEST_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Serialize, Deserialize)]
#[serde(
    tag = "method",
    content = "args",
    rename_all = "snake_case",
    deny_unknown_fields
)]
enum Request {
    Ping {},
    GetChartWorkspace {},
    ListWatchlistScopes { limit: Option<u8>, offset: Option<u32> },
    ReadWatchlist { scope_id: Option<String>, limit: Option<u8>, offset: Option<u32> },
    ReadScreenerResult { kind: ScreenerKind, limit: Option<u8>, offset: Option<u32> },
    ListObservations { limit: Option<u8>, offset: Option<u32> },
    SetChartMarket {
        slot: u8,
        symbol: String,
        period: String,
        trade_sessions: Option<Sessions>,
    },
    ListPineScripts {
        kind: Option<ScriptKind>,
        query: Option<String>,
        limit: Option<u8>,
        offset: Option<u32>,
    },
    GetPineScript {
        script_id: String,
    },
    SavePineIndicator {
        name: String,
        source: String,
    },
    SetChartScript {
        slot: u8,
        action: ChartAction,
        script_id: String,
        hide_instance_id: Option<String>,
    },
    ImportTradingviewScript {
        url: String,
    },
    OpenRun {
        run_id: String,
    },
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum ScriptKind {
    Indicator,
    Strategy,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum ScreenerKind {
    Stock,
    Pine,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Sessions {
    Intraday,
    All,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum ChartAction {
    Show,
    Hide,
}

fn short_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b":_-".contains(&b))
}

impl Request {
    fn valid(&self) -> bool {
        match self {
            Self::Ping {} | Self::GetChartWorkspace {} => true,
            Self::ListWatchlistScopes { limit, .. } | Self::ReadScreenerResult { limit, .. }
            | Self::ListObservations { limit, .. } => limit.is_none_or(|value| (1..=100).contains(&value)),
            Self::ReadWatchlist { scope_id, limit, .. } => scope_id.as_deref().is_none_or(short_id)
                && limit.is_none_or(|value| (1..=100).contains(&value)),
            Self::SetChartMarket {
                slot,
                symbol,
                period,
                ..
            } => {
                *slot <= 3
                    && (4..=40).contains(&symbol.len())
                    && !period.is_empty()
                    && period.len() <= 6
            }
            Self::ListPineScripts { limit, query, .. } => {
                limit.is_none_or(|value| (1..=100).contains(&value))
                    && query
                        .as_ref()
                        .is_none_or(|value| value.chars().count() <= 160)
            }
            Self::GetPineScript { script_id } => short_id(script_id),
            Self::SavePineIndicator { name, source } => {
                !name.trim().is_empty()
                    && name.chars().count() <= 80
                    && !source.is_empty()
                    && source.encode_utf16().count() <= 160_000
            }
            Self::SetChartScript {
                slot,
                action,
                script_id,
                hide_instance_id,
            } => {
                *slot <= 3
                    && short_id(script_id)
                    && hide_instance_id
                        .as_ref()
                        .is_none_or(|id| matches!(action, ChartAction::Show) && short_id(id))
            }
            Self::ImportTradingviewScript { url } => (10..=2048).contains(&url.len()),
            Self::OpenRun { run_id } => {
                run_id.starts_with("run_") && run_id.len() == 54 && short_id(run_id)
            }
        }
    }
}

#[derive(Serialize)]
struct Event {
    id: u64,
    expires_at: u64,
    request: Request,
}


#[derive(Clone, PartialEq, Eq)]
enum Client {
    Desktop,
    Browser(String),
}

struct Grant {
    client: Client,
    descriptor: PathBuf,
    descriptor_content: Vec<u8>,
    token: String,
    pending: Option<(u64, oneshot::Sender<Value>)>,
}

impl Drop for Grant {
    fn drop(&mut self) {
        if fs::read(&self.descriptor).is_ok_and(|bytes| bytes == self.descriptor_content) {
            let _ = fs::remove_file(&self.descriptor);
        }
    }
}

#[derive(Default)]
pub struct AgentControl(Mutex<Option<Grant>>);

impl AgentControl {
    pub fn disable(&self) {
        self.disable_client(&Client::Desktop);
    }

    pub(crate) fn browser_disconnected(&self, session: &str) {
        self.disable_client(&Client::Browser(session.to_owned()));
    }

    fn disable_client(&self, client: &Client) {
        if let Ok(mut current) = self.0.lock() {
            if current.as_ref().is_some_and(|grant| grant.client == *client) {
                current.take();
            }
        }
    }

    pub(crate) fn authorized(&self, token: &str) -> bool {
        self.0.lock().ok().is_some_and(|current| {
            current.as_ref().is_some_and(|grant| bool::from(grant.token.as_bytes().ct_eq(token.as_bytes())))
        })
    }

    fn enabled(&self, client: &Client) -> Result<bool, String> {
        let current = self.0.lock().map_err(|_| "无法读取工作台控制状态。")?;
        Ok(current.as_ref().is_some_and(|grant| grant.client == *client))
    }

    fn set(&self, app: &AppHandle, client: Client, enabled: bool) -> Result<bool, String> {
        let mut current = self.0.lock().map_err(|_| "无法更改工作台控制状态。")?;
        if enabled {
            if !current.as_ref().is_some_and(|grant| grant.client == client) {
                *current = Some(grant(app, client).map_err(|_| "无法开启本机工作台控制。")?);
            }
            Ok(true)
        } else {
            if current.as_ref().is_some_and(|grant| grant.client == client) {
                current.take();
            }
            Ok(false)
        }
    }

    fn pending(&self, client: &Client, id: u64) -> bool {
        self.0.lock().ok().is_some_and(|current| {
            current.as_ref().filter(|grant| grant.client == *client)
                .and_then(|grant| grant.pending.as_ref())
                .is_some_and(|(expected, _)| *expected == id)
        })
    }

    fn reply(&self, client: &Client, id: u64, reply: Value) {
        let Ok(mut current) = self.0.lock() else { return };
        let Some(grant) = current.as_mut().filter(|grant| grant.client == *client) else { return };
        if grant.pending.as_ref().is_some_and(|(expected, _)| *expected == id) {
            let (_, responder) = grant.pending.take().expect("matching pending request");
            let bounded = serde_json::to_vec(&reply).is_ok_and(|bytes| bytes.len() <= MAX_RESPONSE_SIZE);
            let response = if bounded {
                reply
            } else {
                failure("desktop_result_too_large", "工作台响应超出大小上限。")
            };
            let _ = responder.send(response);
        }
    }
}

fn grant(app: &AppHandle, client: Client) -> Result<Grant, Box<dyn std::error::Error>> {
    let port = crate::browser_service::service_port(app).ok_or("找不到本机工作台服务")?;
    let data = crate::platform::app_directory(&app)?;
    let descriptor = data.join("agent-control.json");
    let token = Uuid::new_v4().simple().to_string();
    let descriptor_content = serde_json::to_vec(&json!({ "port": port, "token": token }))?;
    let mut file = tempfile::NamedTempFile::new_in(&data)?;
    file.write_all(&descriptor_content)?;
    file.persist(&descriptor)?;
    Ok(Grant { client, descriptor, descriptor_content, token, pending: None })
}

fn failure(code: &str, message: &str) -> Value {
    json!({ "error": { "code": code, "message": message } })
}

fn unavailable() -> Value {
    failure("desktop_unavailable", "请打开工作台并在 Agent 接入设置中启用本机控制。")
}

fn desktop_visible(app: &AppHandle) -> bool {
    app.get_webview_window("main").is_some_and(|window| window.is_visible().unwrap_or(false))
}

fn setup_command(executable: &str, host: &str, workspace: Option<&str>, windows: bool) -> String {
    let quote = |value: &str| {
        let escape = if windows { "''" } else { "'\\''" };
        format!("'{}'", value.replace('\'', escape))
    };
    let prefix = if windows { "& " } else { "" };
    let mut command = format!("{prefix}{} --agent-setup {host}", quote(executable));
    if let Some(workspace) = workspace {
        command.push_str(&format!(" --data-dir {}", quote(workspace)));
    }
    command
}

fn info(control: &AgentControl, client: &Client) -> Result<Value, String> {
    let enabled = control.enabled(client)?;
    let executable = std::env::current_exe().map_err(|_| "无法定位工作台可执行文件。")?;
    let program = executable.to_str().ok_or("无法显示工作台可执行文件路径。")?;
    let workspace = crate::platform::configured_workspace().flatten();
    let workspace = workspace.as_deref().map(|path| {
        path.to_str().ok_or("无法显示工作区路径。")
    }).transpose()?;
    let versions: Value = serde_json::from_str(include_str!("../../src/agent-contract.json"))
        .map_err(|_| "无法读取 MCP 契约和 Skill 版本。")?;
    Ok(json!({ "enabled": enabled, "executable": executable,
        "workspaceDirectory": crate::platform::workspace_directory(), "versions": versions, "setupCommands": {
        "codex": setup_command(program, "codex", workspace, cfg!(windows)),
        "qoder": setup_command(program, "qoder", workspace, cfg!(windows)),
    } }))
}

struct PendingRequest<'a> {
    control: &'a AgentControl,
    id: u64,
}

impl Drop for PendingRequest<'_> {
    fn drop(&mut self) {
        if let Ok(mut current) = self.control.0.lock() {
            if let Some(grant) = current.as_mut() {
                if grant.pending.as_ref().is_some_and(|(id, _)| *id == self.id) {
                    grant.pending.take();
                }
            }
        }
    }
}

pub(crate) async fn receive(app: &AppHandle, token: &str, input: Value) -> Value {
    let Ok(request) = serde_json::from_value::<Request>(input) else {
        return failure("invalid_request", "不支持的工作台操作或参数。");
    };
    if !request.valid() {
        return failure("invalid_request", "不支持的工作台操作或参数。");
    }
    let control = app.state::<AgentControl>();
    let id = REQUEST_ID.fetch_add(1, Ordering::Relaxed);
    let (sender, receiver) = oneshot::channel();
    let client = {
        let Ok(mut current) = control.0.lock() else { return unavailable() };
        let Some(grant) = current.as_mut().filter(|grant| {
            bool::from(grant.token.as_bytes().ct_eq(token.as_bytes()))
        }) else { return unavailable() };
        if grant.client == Client::Desktop && !desktop_visible(app) {
            return unavailable();
        }
        if matches!(request, Request::Ping {}) {
            return json!({ "result": { "available": true } });
        }
        if grant.pending.is_some() {
            return failure("workspace_busy", "工作台正在处理另一项 Agent 操作，请稍后重试。");
        }
        grant.pending = Some((id, sender));
        grant.client.clone()
    };
    let _pending = PendingRequest { control: &control, id };
    let expires_at = (SystemTime::now() + OPERATION_TIMEOUT)
        .duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
    let event = Event { id, expires_at, request };
    let delivered = match client {
        Client::Desktop => app.emit_to("main", "workbench-agent-request", &event).is_ok(),
        Client::Browser(session) => crate::browser_service::emit_agent_event(app, session, &event),
    };
    if !delivered {
        return unavailable();
    }
    match tokio::time::timeout(OPERATION_TIMEOUT, receiver).await {
        Ok(Ok(reply)) => reply,
        Ok(Err(_)) => unavailable(),
        Err(_) => failure("desktop_timeout", "工作台操作超时。请先查询当前状态，再决定是否重试。"),
    }
}

pub(crate) fn browser_command(
    app: &AppHandle,
    session: &str,
    command: &str,
    args: &Map<String, Value>,
    connected: bool,
) -> Option<Result<Value, String>> {
    let client = Client::Browser(session.to_owned());
    let control = app.state::<AgentControl>();
    let id = || args.get("id").and_then(Value::as_u64).ok_or_else(|| "工作台操作 ID 无效。".to_owned());
    Some(match command {
        "agent_control_info" => info(&control, &client),
        "set_agent_control" => match args.get("enabled").and_then(Value::as_bool) {
            Some(true) if !connected => Err("请先连接工作台事件流。".to_owned()),
            Some(enabled) => control.set(app, client, enabled).map(Value::Bool),
            None => Err("工作台控制状态无效。".to_owned()),
        },
        "agent_control_reply" => id().and_then(|id| {
            let reply = args.get("reply").ok_or_else(|| "缺少工作台操作结果。".to_owned())?;
            control.reply(&client, id, reply.clone());
            Ok(Value::Null)
        }),
        "agent_control_pending" => id().map(|id| Value::Bool(control.pending(&client, id))),
        _ => return None,
    })
}

#[tauri::command]
pub fn agent_control_info(window: WebviewWindow, state: State<'_, AgentControl>) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("只支持在工作台主窗口管理本机接入。".into());
    }
    info(&state, &Client::Desktop)
}

#[tauri::command]
pub fn set_agent_control(window: WebviewWindow, state: State<'_, AgentControl>, enabled: bool) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("只支持在工作台主窗口管理本机接入。".into());
    }
    state.set(window.app_handle(), Client::Desktop, enabled)
}

#[tauri::command]
pub fn agent_control_reply(window: WebviewWindow, state: State<'_, AgentControl>, id: u64, reply: Value) {
    if window.label() == "main" {
        state.reply(&Client::Desktop, id, reply);
    }
}

#[tauri::command]
pub fn agent_control_pending(window: WebviewWindow, state: State<'_, AgentControl>, id: u64) -> bool {
    window.label() == "main" && state.pending(&Client::Desktop, id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn setup_commands_quote_paths_for_each_terminal() {
        assert_eq!(
            setup_command("C:\\Users\\O'Brien\\Trading Workbench.exe", "codex", Some("D:\\Market Work"), true),
            "& 'C:\\Users\\O''Brien\\Trading Workbench.exe' --agent-setup codex --data-dir 'D:\\Market Work'"
        );
        assert_eq!(
            setup_command("/opt/Trading Workbench", "qoder", Some("/tmp/O'Brien"), false),
            "'/opt/Trading Workbench' --agent-setup qoder --data-dir '/tmp/O'\\''Brien'"
        );
        assert_eq!(
            setup_command("/opt/Trading Workbench", "codex", None, false),
            "'/opt/Trading Workbench' --agent-setup codex"
        );
    }

    fn parses(text: &str) -> bool {
        serde_json::from_str::<Request>(text).is_ok_and(|request| request.valid())
    }

    #[test]
    fn allowlisted_requests_reject_unknown_methods_and_fields() {
        assert!(parses(r#"{"method":"list_watchlist_scopes","args":{"limit":10}}"#));
        assert!(parses(r#"{"method":"read_watchlist","args":{"scope_id":"watchlist:default"}}"#));
        assert!(parses(r#"{"method":"read_screener_result","args":{"kind":"pine","offset":0}}"#));
        assert!(parses(r#"{"method":"list_observations","args":{}}"#));
        assert!(!parses(r#"{"method":"read_watchlist","args":{"scope_id":"../private"}}"#));
        assert!(!parses(r#"{"method":"read_screener_result","args":{"kind":"pine","refresh":true}}"#));
        assert!(!parses(r#"{"method":"list_observations","args":{"limit":101}}"#));
        assert!(parses(
            r#"{"method":"set_chart_market","args":{"slot":1,"symbol":"AAPL.US","period":"1D"}}"#
        ));
        assert!(parses(r#"{"method":"get_chart_workspace","args":{}}"#));
        assert!(!parses(
            r#"{"method":"get_chart_workspace","args":{"path":"/tmp/file"}}"#
        ));
        assert!(!parses(
            r#"{"method":"set_chart_market","args":{"slot":9,"symbol":"AAPL.US","period":"1D"}}"#
        ));
        assert!(!parses(
            r#"{"method":"set_chart_market","args":{"slot":1,"symbol":"AAPL.US","period":"1D","path":"/tmp/file"}}"#
        ));
        assert!(!parses(
            r#"{"method":"create_draft_observation","args":{}}"#
        ));
    }
}
