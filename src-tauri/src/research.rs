use std::{
    env,
    ffi::OsString,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

const MAX_REQUEST_BYTES: usize = 8 * 1024 * 1024;
static TASKS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);

const NODE_BINARY: &str = if cfg!(windows) { "node.exe" } else { "node" };

fn runtime_dir() -> Result<PathBuf, String> {
    let exe = env::current_exe().map_err(|_| "无法定位量化工作台")?;
    if let Some(binary_dir) = exe.parent() {
        let packaged = binary_dir.join("research");
        if runtime_is_present(&packaged) {
            return Ok(packaged);
        }
        #[cfg(target_os = "macos")]
        if let Some(contents) = binary_dir.parent() {
            let bundled = contents.join("Resources/research");
            if runtime_is_present(&bundled) {
                return Ok(bundled);
            }
        }
    }
    #[cfg(debug_assertions)]
    {
        let local = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/research-runtime");
        if runtime_is_present(&local) {
            return Ok(local);
        }
    }
    Err("找不到量化工作台研究运行时，请重新安装或构建工作台。".into())
}

fn runtime_is_present(path: &Path) -> bool {
    path.join(NODE_BINARY).is_file() && path.join("service.mjs").is_file()
}

fn service(mode: &str, data_dir: &Path) -> Result<Command, String> {
    let runtime = runtime_dir()?;
    let mut command = Command::new(runtime.join(NODE_BINARY));
    command
        .env_clear()
        .arg(runtime.join("service.mjs"))
        .arg(mode)
        .arg(data_dir)
        .current_dir(runtime);
    #[cfg(windows)]
    {
        if let Some(system_root) = env::var_os("SystemRoot") {
            command.env("SystemRoot", system_root);
        }
        command.env("WORKBENCH_SANDBOX_HOST", env::current_exe().map_err(|_| "无法定位本机研究隔离程序。")?);
        command.env("WORKBENCH_DATA_DIR", data_dir);
    }
    Ok(command)
}

pub(crate) fn start_alert_monitor(app: &AppHandle, port: u16, token: String) {
    use crate::script_alerts::{ScriptAlertMonitor, ScriptMonitorStatus};

    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let result = (|| {
            let path = crate::platform::app_directory(&app).map_err(|_| "找不到脚本提醒数据目录。".to_owned())?;
            service("alert-monitor", &path)?
                .env("WORKBENCH_MONITOR_ENDPOINT", format!("http://127.0.0.1:{port}"))
                .env("WORKBENCH_MONITOR_TOKEN", token)
                .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
                .status().map_err(|_| "无法启动本机脚本提醒服务。".to_owned())
        })();
        if !result.is_ok_and(|status| status.success()) {
            app.state::<ScriptAlertMonitor>().update(&app, ScriptMonitorStatus::Unavailable);
        }
    });
}

fn run_stdio_command(result: Result<Command, String>, operation: &str) -> ! {
    match result {
        Ok(mut command) => {
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                eprintln!("无法启动{operation}：{}", command.exec());
            }
            #[cfg(windows)]
            match command.status() {
                Ok(status) => std::process::exit(status.code().unwrap_or(1)),
                Err(error) => eprintln!("无法启动{operation}：{error}"),
            }
        }
        Err(error) => eprintln!("{error}"),
    }
    std::process::exit(1);
}

fn selected_workspace(mut args: impl Iterator<Item = OsString>) -> Result<Option<PathBuf>, String> {
    let invalid = || "--data-dir 需要一个绝对路径。".to_owned();
    let Some(option) = args.next() else {
        return crate::platform::configured_workspace()
            .map(|path| path.ok_or_else(|| "WORKBENCH_DATA_DIR 需要一个绝对路径。".to_owned()))
            .transpose();
    };
    if option != "--data-dir" {
        return Err(invalid());
    }
    let path = args.next().map(PathBuf::from).ok_or_else(invalid)?;
    if !path.is_absolute() || args.next().is_some() {
        return Err(invalid());
    }
    Ok(Some(path))
}

pub fn launch_mcp(args: impl Iterator<Item = OsString>) -> ! {
    let launch = selected_workspace(args)
        .and_then(|path| path.or_else(crate::platform::workspace_directory)
            .ok_or_else(|| "无法定位量化工作台数据目录。".to_owned()))
        .and_then(|directory| {
            let executable = env::current_exe().map_err(|_| "无法定位量化工作台")?;
            let mut command = service("mcp", &directory)?;
            command.arg(executable);
            Ok(command)
        });
    run_stdio_command(launch, "量化工作台 MCP");
}

pub fn launch_agent_setup(mut args: impl Iterator<Item = OsString>) -> ! {
    let result = (|| {
        let host = args.next();
        let host = host.as_deref()
            .and_then(std::ffi::OsStr::to_str)
            .filter(|host| matches!(*host, "codex" | "claude" | "qoder"))
            .ok_or("用法：--agent-setup codex|claude|qoder [--data-dir <工作区绝对路径>]")?;
        let workspace = selected_workspace(args)?;
        let home = match env::var_os("WORKBENCH_AGENT_HOME") {
            Some(path) => {
                let path = PathBuf::from(path);
                if !path.is_absolute() {
                    return Err("WORKBENCH_AGENT_HOME 需要绝对路径。".into());
                }
                path
            }
            None => dirs::home_dir().ok_or("无法定位本机用户目录。")?,
        };
        let executable = env::current_exe().map_err(|_| "无法定位量化工作台")?;
        let mut command = service("agent-setup", &home)?;
        command.arg(host).arg(executable);
        if let Some(workspace) = workspace {
            command.arg(workspace);
        }
        Ok(command)
    })();
    run_stdio_command(result, "工作台接入助手");
}

#[tauri::command]
pub async fn research_call(app: AppHandle, method: String, args: Value) -> Result<Value, String> {
    if !matches!(
        method.as_str(),
        "freeze_current"
            | "list_snapshots"
            | "get_project_overview"
            | "get_source_coverage"
            | "compare_project_results"
            | "validate_research_task"
            | "create_research_task"
            | "list_research_tasks"
            | "get_research_task"
            | "start_research_task"
            | "resume_research_task"
            | "cancel_research_task"
            | "compute_factor"
            | "combine_factors"
            | "get_factor_series"
            | "list_factor_series"
            | "evaluate_factor"
            | "compare_factors"
            | "prepare_factor_gate"
            | "import_event_batch"
            | "prepare_event_sample"
            | "run_event_study"
            | "get_project_event"
            | "get_run_inputs"
            | "get_snapshot"
            | "list_research_projects"
            | "get_research_project"
            | "create_research_project"
            | "revise_research_project"
            | "link_project_evidence"
            | "append_project_note"
            | "set_project_permission"
            | "set_project_archived"
            | "collect_project_article"
            | "run_backtest"
            | "rerun_backtest"
            | "list_runs"
            | "get_stored_run"
            | "get_research_engines"
            | "run_verification"
            | "get_verification"
            | "run_python_backtest"
            | "inspect_market_coverage"
            | "inspect_current_coverage"
            | "read_cached_research_sample"
            | "create_report_page"
            | "fork_draft"
            | "update_draft"
            | "get_draft"
            | "list_drafts"
            | "list_draft_revisions"
            | "run_draft_backtest"
            | "create_draft"
            | "run_workspace_draft_backtest"
            | "create_experiment"
            | "list_experiments"
            | "get_experiment"
            | "advance_experiment"
            | "set_experiment_stopped"
            | "retry_experiment_failures"
            | "import_csv_dataset"
            | "sync_external_csv_dataset"
            | "list_csv_datasets"
            | "read_csv_dataset"
            | "list_history_datasets"
            | "read_history_dataset"
            | "freeze_history_dataset"
            | "freeze_csv_dataset"
            | "get_run_comparison"
            | "create_comparison_page"
    ) {
        return Err("不支持的桌面研究操作。".into());
    }
    let args = if method == "collect_project_article" {
        crate::market::news::project_article(&app, args).await?
    } else {
        args
    };
    run_research_task(&app, method, args).await
}

pub(crate) async fn draft_observation_candidate(
    app: &AppHandle,
    run_id: &str,
) -> Result<Value, String> {
    run_research_task(
        app,
        "get_draft_observation_candidate".into(),
        json!({ "run_id": run_id }),
    )
    .await
}

#[tauri::command]
pub async fn get_draft_observation_preview(
    app: AppHandle,
    run_id: String,
) -> Result<Value, String> {
    let candidate = draft_observation_candidate(&app, &run_id).await?;
    let input_count = candidate["inputs"]
        .as_object()
        .ok_or("draftObservationIntegrity")?
        .len();
    Ok(json!({
        "runId": candidate["runId"],
        "draftId": candidate["draftId"],
        "draftRevision": candidate["draftRevision"],
        "name": candidate["name"],
        "market": {
            "symbol": candidate["symbol"],
            "period": candidate["period"],
            "tradeSessions": candidate["tradeSessions"],
        },
        "inputCount": input_count,
        "parameterValues": candidate["parameterValues"],
    }))
}

async fn run_research_task(app: &AppHandle, method: String, args: Value) -> Result<Value, String> {
    let busy = "已有研究任务正在运行。";
    let _permit = if matches!(
        method.as_str(),
        "list_history_datasets"
            | "list_research_projects"
            | "get_research_project"
            | "get_project_overview"
            | "get_project_event"
            | "get_source_coverage"
            | "get_research_task"
            | "list_research_tasks"
            | "validate_research_task"
            | "list_factor_series"
            | "get_factor_series"
            | "compare_factors"
            | "compare_project_results"
            | "read_history_dataset"
            | "freeze_history_dataset"
            | "list_csv_datasets"
            | "list_drafts"
            | "list_draft_revisions"
            | "get_draft"
            | "get_stored_run"
            | "get_research_engines"
    ) {
        tokio::time::timeout(Duration::from_secs(5), TASKS.acquire())
            .await
            .map_err(|_| busy)?
            .map_err(|_| busy)?
    } else {
        TASKS.try_acquire().map_err(|_| busy)?
    };
    let path = crate::platform::app_directory(&app)
        .map_err(|_| "无法定位本地研究目录。")?;
    tauri::async_runtime::spawn_blocking(move || invoke(&path, method, args))
        .await
        .map_err(|_| "研究任务意外退出。")?
}

fn invoke(data_dir: &Path, method: String, args: Value) -> Result<Value, String> {
    let request = serde_json::to_vec(&json!({ "method": method, "args": args }))
        .map_err(|_| "无法编码研究参数。")?;
    if request.len() > MAX_REQUEST_BYTES {
        return Err("研究输入超过大小上限。".into());
    }
    let mut child = service("invoke", data_dir)?
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "无法启动本机研究服务。")?;
    let sent = child
        .stdin
        .take()
        .is_some_and(|mut stdin| stdin.write_all(&request).is_ok());
    if !sent {
        let _ = child.kill();
        let _ = child.wait();
        return Err("无法提交研究参数。".into());
    }
    let output = child.wait_with_output().map_err(|_| "本机研究服务中断。")?;
    let mut response: Value =
        serde_json::from_slice(&output.stdout).map_err(|_| "本机研究服务未返回结果。")?;
    if let Some(error) = response.get("error").and_then(Value::as_str) {
        return Err(error.to_owned());
    }
    if output.status.success() {
        if let Some(result) = response
            .as_object_mut()
            .and_then(|object| object.remove("result"))
        {
            return Ok(result);
        }
    }
    Err("本机研究运行未完成。".into())
}
