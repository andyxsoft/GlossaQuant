use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};

pub(crate) mod cli;

const VERSION: &str = env!("CARGO_PKG_VERSION");
const REPOSITORY: &str = "andyxsoft/GlossaQuant";
const DAY: Duration = Duration::from_secs(24 * 60 * 60);
const CHECK_TICK: Duration = Duration::from_secs(60);
const MAX_ARCHIVE_SIZE: u64 = 200 * 1024 * 1024;
const JOB_PREFIX: &str = "job-";

type UpdateResult<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Tag {
    name: String,
    commit: Commit,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Commit {
    sha: String,
}

fn valid_sha(sha: &str) -> bool {
    sha.len() == 40
        && sha
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

impl Tag {
    fn version(&self) -> Option<[u64; 3]> {
        if !valid_sha(&self.commit.sha) {
            return None;
        }
        version(self.name.strip_prefix('v')?)
    }
}

fn version(value: &str) -> Option<[u64; 3]> {
    let mut parts = value.split('.');
    let mut result = [0; 3];
    for component in &mut result {
        let part = parts.next()?;
        let number: u64 = part.parse().ok()?;
        if part != number.to_string() {
            return None;
        }
        *component = number;
    }
    parts.next().is_none().then_some(result)
}

fn newest(tags: impl IntoIterator<Item = Tag>) -> Option<Tag> {
    tags.into_iter()
        .filter_map(|tag| Some((tag.version()?, tag)))
        .max_by_key(|(version, _)| *version)
        .map(|(_, tag)| tag)
}

#[derive(Default, Deserialize, Serialize)]
struct Check {
    checked_at: u64,
    failed: bool,
    latest: Option<Tag>,
}

impl Check {
    fn available(&self) -> Option<&Tag> {
        let current = version(VERSION)?;
        self.latest
            .as_ref()
            .filter(|tag| tag.version().is_some_and(|candidate| candidate > current))
    }

    fn due(&self, now: u64) -> bool {
        self.checked_at > now || now - self.checked_at >= DAY.as_secs()
    }
}

#[derive(Deserialize, Serialize)]
struct Job {
    tag: Tag,
    program: PathBuf,
    install_dir: PathBuf,
    workspace: PathBuf,
    pid: u32,
    browser: bool,
    #[serde(default)]
    cli_from: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct Outcome {
    tag: String,
    failed: bool,
}

#[derive(Default)]
pub(crate) struct SoftwareUpdate(AtomicBool);

impl SoftwareUpdate {
    pub(crate) fn installing(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UpdateStatus {
    current: &'static str,
    latest: Option<String>,
    checked: bool,
    check_failed: bool,
    installing: bool,
    install_supported: bool,
    install_failed: bool,
}

fn update_directory(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(crate::platform::app_directory(app)?.join("software-update"))
}

fn installed_program() -> Option<(PathBuf, PathBuf)> {
    let program = std::env::current_exe().ok()?;
    #[cfg(unix)]
    let program = fs::canonicalize(program).ok()?;
    let directory = program.parent()?;
    if cli::browser_version(directory).as_deref() == Some(VERSION) {
        return Some((program.clone(), directory.to_owned()));
    }
    #[cfg(target_os = "macos")]
    {
        let bundle = directory.parent()?.parent()?;
        if bundle.file_name()? != "GlossaQuant.app" || !bundle.join("Contents/Info.plist").is_file()
        {
            return None;
        }
        Some((program.clone(), bundle.parent()?.to_owned()))
    }
    #[cfg(not(target_os = "macos"))]
    None
}

fn read<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

fn write(path: &Path, value: &impl Serialize) -> UpdateResult<()> {
    let mut file = tempfile::NamedTempFile::new_in(
        path.parent()
            .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?,
    )?;
    serde_json::to_writer(&mut file, value)?;
    file.persist(path)?;
    Ok(())
}

fn worker_lock(directory: &Path) -> io::Result<File> {
    OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(directory.join("worker.lock"))
}

fn github_client(timeout: Duration) -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("GlossaQuant/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(8))
        .timeout(timeout)
        .build()
}

async fn fetch_tags() -> UpdateResult<Option<Tag>> {
    let client = github_client(Duration::from_secs(12))?;
    let mut latest = None;
    for page in 1..=100 {
        let response = client
            .get(format!("https://api.github.com/repos/{REPOSITORY}/tags"))
            .header("Accept", "application/vnd.github+json")
            .query(&[("per_page", 100), ("page", page)])
            .send()
            .await?
            .error_for_status()?;
        let tags = response.json::<Vec<Tag>>().await?;
        let done = tags.len() < 100;
        latest = newest(latest.into_iter().chain(tags));
        if done {
            return Ok(latest);
        }
    }
    Err(io::Error::other("GitHub tag pagination exceeded the limit.").into())
}

pub(crate) fn start(app: &AppHandle) {
    let Ok(directory) = update_directory(app) else {
        return;
    };
    if installed_program().is_none() || crate::platform::private_directory(&directory).is_err() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let path = directory.join("check.json");
        let mut cache: Check = read(&path).unwrap_or_default();
        loop {
            if let Ok(lock) = worker_lock(&directory) {
                if lock.try_lock().is_ok() {
                    // A running helper holds the lock until the installer has finished.
                    // Keep recent directories so the freshly spawned worker can acquire it.
                    for entry in fs::read_dir(&directory)
                        .into_iter()
                        .flatten()
                        .filter_map(Result::ok)
                    {
                        if entry
                            .file_name()
                            .to_str()
                            .is_some_and(|name| name.starts_with(JOB_PREFIX))
                            && entry.file_type().is_ok_and(|kind| kind.is_dir())
                            && entry
                                .metadata()
                                .and_then(|meta| meta.modified())
                                .is_ok_and(|time| time.elapsed().is_ok_and(|age| age > DAY))
                        {
                            let _ = fs::remove_dir_all(entry.path());
                        }
                    }
                }
            }
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs();
            if cache.due(now) {
                cache.checked_at = now;
                cache.failed = true;
                let _ = write(&path, &cache);
                match fetch_tags().await {
                    Ok(tags) => {
                        cache.latest = tags;
                        cache.failed = false;
                    }
                    Err(_) => {}
                }
                let _ = write(&path, &cache);
            }
            tokio::time::sleep(CHECK_TICK).await;
        }
    });
}

#[tauri::command]
pub(crate) async fn software_update_status(app: AppHandle) -> Result<UpdateStatus, String> {
    let directory = update_directory(&app).map_err(|error| error.to_string())?;
    let cache: Check = read(&directory.join("check.json")).unwrap_or_default();
    let latest = cache.available().map(|tag| tag.name.clone());
    let outcome: Option<Outcome> = read(&directory.join("result.json"));
    let state = app.state::<SoftwareUpdate>();
    let worker_running = worker_lock(&directory)
        .is_ok_and(|lock| matches!(lock.try_lock(), Err(fs::TryLockError::WouldBlock)));
    Ok(UpdateStatus {
        current: VERSION,
        checked: cache.checked_at != 0,
        check_failed: cache.failed,
        installing: state.installing() || worker_running,
        install_supported: installed_program().is_some(),
        install_failed: outcome
            .is_some_and(|outcome| outcome.failed && latest.as_ref() == Some(&outcome.tag)),
        latest,
    })
}

#[tauri::command]
pub(crate) async fn install_software_update(
    app: AppHandle,
    tag: String,
    view: Option<String>,
) -> Result<(), String> {
    let directory = update_directory(&app).map_err(|error| error.to_string())?;
    let cache: Check = read(&directory.join("check.json")).unwrap_or_default();
    let target = cache
        .available()
        .filter(|target| target.name == tag)
        .ok_or_else(|| "目标版本已变更。".to_owned())?;
    let (program, install_dir) = installed_program().ok_or("此工作台需要从正式安装入口升级。")?;
    let workspace = crate::platform::app_directory(&app).map_err(|error| error.to_string())?;
    let browser = view.is_some() && view.as_deref() != Some("main");
    let state = app.state::<SoftwareUpdate>();
    if state.0.swap(true, Ordering::AcqRel) {
        return Err("升级正在进行。".into());
    }
    let job = Job {
        tag: target.clone(),
        program,
        install_dir,
        workspace,
        pid: std::process::id(),
        browser,
        cli_from: None,
    };
    if let Err(error) = start_worker(app.clone(), &directory, &job) {
        state.0.store(false, Ordering::Release);
        return Err(error.to_string());
    }
    Ok(())
}

fn start_worker(app: AppHandle, directory: &Path, job: &Job) -> UpdateResult<()> {
    let (mut child, stage) = spawn_worker(directory, job)?;
    let directory = directory.to_path_buf();
    let target = job.tag.name.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            match child.try_wait() {
                Ok(None) => {}
                result => {
                    if !matches!(result, Ok(Some(status)) if status.success()) {
                        let _ = write(
                            &directory.join("result.json"),
                            &Outcome {
                                tag: target,
                                failed: true,
                            },
                        );
                    }
                    let _ = fs::remove_dir_all(stage);
                    app.state::<SoftwareUpdate>()
                        .0
                        .store(false, Ordering::Release);
                    break;
                }
            }
            if stage.join("ready").is_file() {
                app.exit(0);
                break;
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    });
    Ok(())
}

fn spawn_worker(directory: &Path, job: &Job) -> UpdateResult<(std::process::Child, PathBuf)> {
    let lock = worker_lock(directory)?;
    lock.try_lock()?;
    let stage = tempfile::Builder::new()
        .prefix(JOB_PREFIX)
        .tempdir_in(directory)?;
    write(&stage.path().join("job.json"), job)?;
    let log = File::create(directory.join("install.log"))?;

    #[cfg(windows)]
    let mut command = {
        let program = stage.path().join("updater.exe");
        fs::copy(std::env::current_exe()?, &program)?;
        Command::new(program)
    };
    #[cfg(not(windows))]
    let mut command = Command::new(&job.program);

    detach(&mut command);
    // Release before spawn so only the worker owns the lock during installation.
    drop(lock);
    let child = command
        .arg("--apply-software-update")
        .arg(stage.path())
        .current_dir(directory)
        .stdin(Stdio::null())
        .stdout(log.try_clone()?)
        .stderr(log)
        .spawn()?;
    Ok((child, stage.keep()))
}

pub(crate) fn run_worker(stage: &Path) -> UpdateResult<()> {
    let job: Job =
        read(&stage.join("job.json")).ok_or_else(|| io::Error::from(io::ErrorKind::InvalidData))?;
    let directory = stage
        .parent()
        .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?;
    let install = install_locked(directory, stage, &job);
    if let Err(error) = &install {
        eprintln!("GlossaQuant {}: {error}", job.tag.name);
    }
    let ready = stage.join("ready").exists();
    let _ = fs::remove_dir_all(stage.join("source"));
    let _ = fs::remove_file(stage.join("source.tar.gz"));
    let _ = write(
        &directory.join("result.json"),
        &Outcome {
            tag: job.tag.name.clone(),
            failed: install.is_err(),
        },
    );
    if job.cli_from.is_some() {
        write(
            &stage.join("outcome.json"),
            &Outcome {
                tag: job.tag.name.clone(),
                failed: install.is_err(),
            },
        )?;
    } else if ready {
        let mut command = Command::new(&job.program);
        if job.browser {
            command.arg("--browser");
        }
        detach(&mut command);
        command
            .env("WORKBENCH_DATA_DIR", &job.workspace)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
    }
    install
}

fn install_locked(directory: &Path, stage: &Path, job: &Job) -> UpdateResult<()> {
    let lock = worker_lock(directory)?;
    lock.try_lock()
        .map_err(|_| "其他升级正在执行，请稍后重试。")?;
    let _service = if job.cli_from.is_some() {
        Some(cli::reserve_workspace(&job.workspace)?)
    } else {
        None
    };
    tauri::async_runtime::block_on(prepare_and_install(stage, job))
}

fn detach(command: &mut Command) {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x00000008 | 0x00000200); // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    }
}

async fn prepare_and_install(stage: &Path, job: &Job) -> UpdateResult<()> {
    let candidate = job
        .tag
        .version()
        .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidData))?;
    if version(job.cli_from.as_deref().unwrap_or(VERSION))
        .is_none_or(|current| candidate <= current)
    {
        return Err(io::Error::other("The target version must be newer.").into());
    }
    let archive = stage.join("source.tar.gz");
    let mut response = github_client(Duration::from_secs(180))?
        .get(format!(
            "https://codeload.github.com/{REPOSITORY}/tar.gz/{}",
            job.tag.commit.sha
        ))
        .send()
        .await?
        .error_for_status()?;
    let mut received = 0;
    let mut writer = File::create(&archive)?;
    while let Some(chunk) = response.chunk().await? {
        received += chunk.len() as u64;
        if received > MAX_ARCHIVE_SIZE {
            return Err(io::Error::other("The source archive exceeds the size limit.").into());
        }
        writer.write_all(&chunk)?;
    }
    drop(writer);

    let source = stage.join("source");
    fs::create_dir(&source)?;
    let extracted = Command::new(if cfg!(windows) { "tar.exe" } else { "tar" })
        .arg("-xzf")
        .arg(&archive)
        .arg("-C")
        .arg(&source)
        .arg("--strip-components=1")
        .status()?;
    if !extracted.success() {
        return Err(io::Error::other("Could not extract the source archive.").into());
    }
    let install = install_source(stage, job, &source);
    if job.cli_from.is_some() {
        let log = job.workspace.join("software-update/install.log");
        if log.is_file() {
            return install
                .map_err(|error| format!("{error} 升级日志路径 {}", log.display()).into());
        }
    }
    install
}

fn install_source(stage: &Path, job: &Job, source: &Path) -> UpdateResult<()> {
    let package: serde_json::Value = read(&source.join("package.json"))
        .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidData))?;
    if package.get("version").and_then(|value| value.as_str()) != job.tag.name.strip_prefix('v') {
        return Err(io::Error::other("The source version does not match the GitHub tag.").into());
    }

    let mut installer = if cfg!(windows) {
        let mut command = Command::new("powershell.exe");
        command.args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            "scripts/setup-windows.ps1",
        ]);
        command
    } else {
        let mut command = Command::new("/bin/sh");
        command.arg(if cfg!(target_os = "macos") {
            "scripts/setup.sh"
        } else {
            "scripts/setup-linux.sh"
        });
        if cfg!(target_os = "macos") && job.program.parent() == Some(&job.install_dir) {
            command.arg("--browser-only");
        }
        command
    };
    for (key, _) in std::env::vars_os() {
        let name = key.to_string_lossy().to_ascii_uppercase();
        if name.starts_with("LONGBRIDGE_")
            || name.starts_with("LONGPORT_")
            || matches!(name.as_str(), "GH_TOKEN" | "GITHUB_TOKEN")
        {
            installer.env_remove(key);
        }
    }
    installer
        .current_dir(source)
        .env("WORKBENCH_INSTALL_DIR", &job.install_dir)
        .env("WORKBENCH_DATA_DIR", &job.workspace)
        .env("WORKBENCH_UPDATE_COMMIT", &job.tag.commit.sha)
        .env(
            "WORKBENCH_UPDATE_FROM_VERSION",
            job.cli_from.as_deref().unwrap_or(VERSION),
        );
    if job.cli_from.is_some() {
        installer
            .env_remove("WORKBENCH_UPDATE_GATE")
            .env_remove("WORKBENCH_UPDATE_PARENT_PID");
        #[cfg(not(windows))]
        {
            let log = File::create(stage.parent().unwrap().join("install.log"))?;
            installer.stdout(log.try_clone()?).stderr(log);
        }
    } else {
        installer
            .env("WORKBENCH_UPDATE_GATE", stage.join("ready"))
            .env("WORKBENCH_UPDATE_PARENT_PID", job.pid.to_string());
    }
    let status = installer.status()?;
    if !status.success() || (job.cli_from.is_none() && !stage.join("ready").is_file()) {
        return Err(io::Error::other(format!(
            "The installer did not complete the upgrade ({status})."
        ))
        .into());
    }
    if job.cli_from.is_some() {
        cli::verify_install(job)?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn open_software_update_log(app: AppHandle) -> Result<(), String> {
    let file = update_directory(&app)
        .map_err(|error| error.to_string())?
        .join("install.log");
    tauri::async_runtime::spawn_blocking(move || crate::platform::open_item(file.as_os_str()))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tag(name: &str) -> Tag {
        Tag {
            name: name.into(),
            commit: Commit {
                sha: "a".repeat(40),
            },
        }
    }

    #[test]
    fn stable_tags_are_compared_numerically() {
        let candidate = newest(
            ["v0.2.9", "v0.2.10", "v9.1.0-rc.1", "v03.0.0", "7.0.0"]
                .into_iter()
                .map(tag),
        )
        .unwrap();
        assert_eq!(candidate.name, "v0.2.10");
        assert!(version("0.2.0+1").is_none());
        assert!(version("0.2.+1").is_none());
        let cache = Check {
            latest: Some(tag(&format!("v{VERSION}"))),
            ..Default::default()
        };
        assert!(cache.available().is_none());
    }

    #[test]
    fn daily_window_survives_restarts_and_recoverable_failures() {
        let cache = Check {
            checked_at: DAY.as_secs(),
            failed: true,
            latest: None,
        };
        let restored: Check = serde_json::from_slice(&serde_json::to_vec(&cache).unwrap()).unwrap();
        assert!(!restored.due(DAY.as_secs() * 2 - 1));
        assert!(restored.due(DAY.as_secs() * 2));
        assert!(restored.due(DAY.as_secs() - 1));
    }
}
