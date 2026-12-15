use super::*;
use serde_json::{json, Value};
use std::ffi::OsString;

const USAGE: &str = "GlossaQuant
  trading-workbench --version
  trading-workbench --check-update
  trading-workbench --upgrade [--to vX.Y.Z] [--commit SHA]
  可选参数  --json  --data-dir 绝对路径
  管理已有独立网页版  --install-dir 程序目录 --data-dir 工作区目录";
const PROGRAM: &str = if cfg!(windows) {
    "trading-workbench.exe"
} else {
    "trading-workbench"
};

#[derive(Default)]
struct Options {
    install: Option<PathBuf>,
    data: Option<PathBuf>,
    tag: Option<String>,
    commit: Option<String>,
}

fn parse(action: &str, args: Vec<OsString>) -> UpdateResult<Options> {
    let mut args = args.into_iter();
    let mut opts = Options::default();
    let mut json = false;
    while let Some(flag) = args.next() {
        let mut value = || args.next().ok_or(USAGE);
        match flag.to_str() {
            Some("--json") if !json => json = true,
            Some("--data-dir") if opts.data.is_none() => opts.data = Some(value()?.into()),
            Some("--install-dir") if opts.install.is_none() => opts.install = Some(value()?.into()),
            Some("--to") if action == "--upgrade" && opts.tag.is_none() => {
                let tag = value()?.into_string().map_err(|_| USAGE)?;
                tag.strip_prefix('v').and_then(version).ok_or(USAGE)?;
                opts.tag = Some(tag);
            }
            Some("--commit") if action == "--upgrade" && opts.commit.is_none() => {
                let sha = value()?.into_string().map_err(|_| USAGE)?;
                if !valid_sha(&sha) {
                    return Err(USAGE.into());
                }
                opts.commit = Some(sha);
            }
            _ => return Err(USAGE.into()),
        }
    }
    if opts.install.is_some() && opts.data.is_none() {
        return Err("指定独立安装时须同时指定 --data-dir。".into());
    }
    for path in [&opts.install, &opts.data].into_iter().flatten() {
        if !path.is_absolute() || path.to_string_lossy().contains(['\r', '\n']) {
            return Err("请使用不含换行的绝对路径。".into());
        }
    }
    Ok(opts)
}

pub(super) fn browser_version(directory: &Path) -> Option<String> {
    let regular = |path: &Path| path.symlink_metadata().is_ok_and(|m| m.is_file());
    let marker = |name: &str| {
        let path = directory.join(name);
        if !regular(&path) {
            return None;
        }
        Some(fs::read_to_string(path).ok()?.trim().to_owned())
    };
    if !directory.symlink_metadata().ok()?.is_dir()
        || !regular(&directory.join(PROGRAM))
        || marker("workbench-id")? != "local.trading.workbench"
    {
        return None;
    }
    let current = marker("workbench-version")?;
    version(&current)?;
    Some(current)
}

pub(super) fn reserve_workspace(workspace: &Path) -> UpdateResult<File> {
    let lock = crate::browser_service::service_lock(workspace)?;
    match lock.try_lock() {
        Ok(()) => Ok(lock),
        Err(fs::TryLockError::WouldBlock) => Err("工作台仍在运行。请退出工作台或关闭所有网页，等待服务空闲后重试。后台提醒可能会让服务继续运行。".into()),
        Err(fs::TryLockError::Error(error)) => Err(error.into()),
    }
}

pub(super) fn verify_install(job: &Job) -> UpdateResult<()> {
    let current = if job.program.parent() == Some(&job.install_dir) {
        browser_version(&job.install_dir)
    } else {
        let plist = job.install_dir.join("GlossaQuant.app/Contents/Info.plist");
        let out = Command::new("/usr/libexec/PlistBuddy")
            .args(["-c", "Print :CFBundleShortVersionString"])
            .arg(plist)
            .output()?;
        out.status
            .success()
            .then(|| String::from_utf8_lossy(&out.stdout).trim().to_owned())
    };
    if !job.program.is_file() || current.as_deref() != job.tag.name.strip_prefix('v') {
        return Err("安装后版本校验失败，请核对安装目录和升级日志。".into());
    }
    Ok(())
}

pub(crate) fn run(action: &str, args: impl Iterator<Item = OsString>) -> i32 {
    let args: Vec<_> = args.collect();
    let json = args.iter().any(|arg| arg == "--json");
    let result = parse(action, args).and_then(|opts| {
        execute(action, opts, || {
            tauri::async_runtime::block_on(fetch_tags())?.ok_or_else(|| "未找到正式版本。".into())
        })
    });
    let (code, report) = match result {
        Ok(report) => (0, report),
        Err(error) => (1, json!({"status":"error", "message":error.to_string()})),
    };
    if json {
        println!("{report}");
    } else if code == 0 {
        println!("{}", report["message"].as_str().unwrap_or_default());
    } else {
        eprintln!(
            "GlossaQuant  {}",
            report["message"].as_str().unwrap_or_default()
        );
    }
    code
}

fn execute(
    action: &str,
    opts: Options,
    fetch: impl FnOnce() -> UpdateResult<Tag>,
) -> UpdateResult<Value> {
    if action == "--help" {
        return Ok(json!({"status":"help","message":USAGE}));
    }
    let (current, installed) = if let Some(directory) = opts.install {
        let current =
            browser_version(&directory).ok_or("目标目录缺少有效的独立工作台程序或安装标识。")?;
        let directory = fs::canonicalize(directory)?;
        (current, Some((directory.join(PROGRAM), directory)))
    } else {
        (VERSION.to_owned(), installed_program())
    };
    let mut output = json!({
        "current": current, "installSupported": installed.is_some(),
        "status": "version", "message": format!("GlossaQuant v{current}")
    });
    if action == "--version" {
        return Ok(output);
    }
    let latest = fetch().map_err(|error| format!("查询 GitHub 正式版本失败，{error}"))?;
    let available = latest.version().ok_or("无效的正式标签或提交。")?
        > version(&current).ok_or("本机版本无效。")?;
    if opts.tag.as_ref().is_some_and(|tag| tag != &latest.name)
        || opts
            .commit
            .as_ref()
            .is_some_and(|sha| sha != &latest.commit.sha)
    {
        return Err("正式标签或提交与指定目标不一致，请重新检查。".into());
    }
    output["latest"] = json!(latest.name);
    output["commit"] = json!(latest.commit.sha);
    output["available"] = json!(available);
    if !available || action == "--check-update" {
        output["status"] = json!(if available { "available" } else { "up_to_date" });
        let hint = if !available {
            "没有更新。"
        } else if installed.is_some() {
            "可运行 --upgrade 升级。"
        } else {
            "开发构建仅支持检查，请指定已安装的网页版目录。"
        };
        output["message"] = json!(format!(
            "当前 v{current}，最新正式版 {}。{hint}",
            latest.name
        ));
        return Ok(output);
    }
    let (program, install_dir) = installed.ok_or("当前程序不在受支持的安装目录。请从已安装的工作台升级，或指定 --install-dir 和 --data-dir。")?;
    let workspace = opts
        .data
        .or_else(crate::platform::workspace_directory)
        .ok_or("工作区目录必须为绝对路径。")?;
    let workspace =
        fs::canonicalize(workspace).map_err(|_| "找不到原工作区，请核对 --data-dir。")?;
    let root = if program.parent() == Some(&install_dir) {
        install_dir.clone()
    } else {
        install_dir.join("GlossaQuant.app")
    };
    if workspace.starts_with(&root) || root.starts_with(&workspace) {
        return Err("请将程序与工作区放在互不包含的独立目录。".into());
    }
    let directory = workspace.join("software-update");
    crate::platform::private_directory(&directory)?;
    let job = Job {
        tag: latest,
        program,
        install_dir,
        workspace,
        browser: true,
        pid: std::process::id(),
        cli_from: Some(current.clone()),
    };
    output["log"] = json!(directory.join("install.log"));
    #[cfg(windows)]
    {
        // The running executable cannot replace its own installation on Windows.
        drop(reserve_workspace(&job.workspace)?);
        let (_, stage) = spawn_worker(&directory, &job)?;
        let result = stage.join("outcome.json");
        output["status"] = json!("started");
        output["outcome"] = json!(result);
        output["message"] = json!(format!("已启动升级，请核对结果文件 {}", result.display()));
    }
    #[cfg(not(windows))]
    {
        let stage = tempfile::Builder::new()
            .prefix(JOB_PREFIX)
            .tempdir_in(&directory)?;
        install_locked(&directory, stage.path(), &job)?;
        output["status"] = json!("upgraded");
        output["previous"] = json!(current);
        output["current"] = json!(&job.tag.name[1..]);
        output["available"] = json!(false);
        output["message"] = json!(format!(
            "已从 v{current} 升级到 {}，请用原入口打开工作台。",
            job.tag.name
        ));
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tag(name: &str) -> UpdateResult<Tag> {
        Ok(Tag {
            name: name.into(),
            commit: Commit {
                sha: "a".repeat(40),
            },
        })
    }

    fn setup(root: &Path) -> Options {
        let dir = root.join("web service");
        let data = root.join("研究 workspace");
        fs::create_dir_all(&dir).unwrap();
        fs::create_dir_all(&data).unwrap();
        fs::write(dir.join(PROGRAM), "old").unwrap();
        fs::write(dir.join("workbench-id"), "local.trading.workbench\n").unwrap();
        fs::write(dir.join("workbench-version"), "0.4.0\n").unwrap();
        fs::write(data.join("keep"), "existing data").unwrap();
        Options {
            install: Some(dir),
            data: Some(data),
            ..Default::default()
        }
    }

    #[test]
    fn checks_are_read_only_and_upgrades_never_downgrade() {
        let root = tempfile::tempdir().unwrap();
        let opts = || setup(root.path());
        let report = execute("--version", opts(), || panic!("unexpected network")).unwrap();
        assert_eq!(report["current"], "0.4.0");
        let report = execute("--check-update", opts(), || tag("v0.4.10")).unwrap();
        assert_eq!(report["status"], "available");
        assert_eq!(report["commit"], "a".repeat(40));
        for latest in ["v0.4.0", "v0.3.9"] {
            let report = execute("--upgrade", opts(), || tag(latest)).unwrap();
            assert_eq!(report["status"], "up_to_date");
        }
        assert!(execute("--upgrade", opts(), || Err("offline".into())).is_err());
        assert!(execute("--upgrade", opts(), || tag("v0.5.0-rc1")).is_err());
        assert!(!root.path().join("研究 workspace/software-update").exists());
    }

    #[test]
    fn reject_bad_arguments_and_changed_tag_or_commit() {
        for args in [
            vec!["--to", "0.4.1"],
            vec!["--commit", "abcd"],
            vec!["--unknown"],
            vec!["--data-dir", "relative"],
            vec!["--install-dir"],
            vec!["--json", "--json"],
        ] {
            assert!(parse("--upgrade", args.into_iter().map(Into::into).collect()).is_err());
        }
        let root = tempfile::tempdir().unwrap();
        let mut opts = setup(root.path());
        opts.tag = Some("v0.4.1".into());
        assert!(execute("--upgrade", opts, || tag("v0.4.2")).is_err());
        let mut opts = setup(root.path());
        opts.commit = Some("b".repeat(40));
        assert!(execute("--upgrade", opts, || tag("v0.4.1")).is_err());
        assert!(!root.path().join("研究 workspace/software-update").exists());
    }

    #[test]
    fn protects_unmanaged_paths_and_workspaces() {
        let root = tempfile::tempdir().unwrap();
        let mut opts = setup(root.path());
        opts.data = opts.install.clone();
        let error = execute("--upgrade", opts, || tag("v0.4.1")).unwrap_err();
        assert!(error.to_string().contains("独立目录"));
        let opts = setup(root.path());
        fs::write(opts.install.as_ref().unwrap().join("workbench-id"), "other").unwrap();
        assert!(execute("--upgrade", opts, || panic!("unexpected network")).is_err());
        let error = execute("--upgrade", Options::default(), || tag("v99.0.0")).unwrap_err();
        assert!(error.to_string().contains("安装目录"));
    }

    #[test]
    fn refuses_active_workspace_or_concurrent_install() {
        let root = tempfile::tempdir().unwrap();
        let opts = setup(root.path());
        let data = opts.data.clone().unwrap();
        let service = reserve_workspace(&data).unwrap();
        let error = execute("--upgrade", opts, || tag("v0.4.1")).unwrap_err();
        assert!(error.to_string().contains("仍在运行"));
        drop(service);
        let other = worker_lock(&data.join("software-update")).unwrap();
        other.try_lock().unwrap();
        assert!(execute("--upgrade", setup(root.path()), || tag("v0.4.1")).is_err());
        assert_eq!(
            fs::read_to_string(data.join("keep")).unwrap(),
            "existing data"
        );
    }

    #[cfg(unix)]
    #[test]
    fn installer_checks_source_version_gate_and_result() {
        let root = tempfile::tempdir().unwrap();
        let opts = setup(root.path());
        let data = opts.data.unwrap();
        let dir = opts.install.unwrap();
        let stage = root.path().join("job");
        let source = stage.join("source");
        fs::create_dir_all(source.join("scripts")).unwrap();
        let setup = if cfg!(target_os = "macos") {
            "setup.sh"
        } else {
            "setup-linux.sh"
        };
        let script = source.join("scripts").join(setup);
        let mut job = Job {
            tag: tag("v0.4.1").unwrap(),
            program: dir.join(PROGRAM),
            install_dir: dir.clone(),
            workspace: data.clone(),
            pid: 1,
            browser: true,
            cli_from: Some("0.4.0".into()),
        };
        let package = source.join("package.json");
        fs::write(&package, r#"{"version":"0.4.2"}"#).unwrap();
        fs::write(&script, "touch unexpected").unwrap();
        assert!(install_source(&stage, &job, &source).is_err());
        assert!(!source.join("unexpected").exists());
        fs::write(&package, r#"{"version":"0.4.1"}"#).unwrap();
        fs::write(&script, "exit 1").unwrap();
        assert!(install_source(&stage, &job, &source).is_err());
        fs::write(&script, "exit 0").unwrap();
        assert!(install_source(&stage, &job, &source).is_err());
        assert_eq!(browser_version(&dir).as_deref(), Some("0.4.0"));
        fs::write(
            &script,
            r#"
set -eu
if [ "$(uname -s)" = Darwin ]; then [ "$1" = --browser-only ]; fi
[ -z "${WORKBENCH_UPDATE_GATE:-}" ]
[ -z "${WORKBENCH_UPDATE_PARENT_PID:-}" ]
[ "$WORKBENCH_UPDATE_FROM_VERSION" = 0.4.0 ]
[ "$(cat "$WORKBENCH_DATA_DIR/keep")" = "existing data" ]
echo installer-log
echo 0.4.1 > "$WORKBENCH_INSTALL_DIR/workbench-version"
"#,
        )
        .unwrap();
        install_source(&stage, &job, &source).unwrap();
        assert_eq!(
            fs::read_to_string(root.path().join("install.log"))
                .unwrap()
                .trim(),
            "installer-log"
        );
        assert_eq!(browser_version(&dir).as_deref(), Some("0.4.1"));
        assert!(!stage.join("ready").exists());
        job.cli_from = None;
        fs::write(&script, "exit 0").unwrap();
        assert!(install_source(&stage, &job, &source).is_err());
        fs::write(
            &script,
            r#"test "$WORKBENCH_UPDATE_PARENT_PID" = 1 && touch "$WORKBENCH_UPDATE_GATE""#,
        )
        .unwrap();
        install_source(&stage, &job, &source).unwrap();
        assert!(stage.join("ready").is_file());
    }
}
