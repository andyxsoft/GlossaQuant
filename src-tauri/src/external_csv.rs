use std::{
    collections::BTreeMap,
    fs::{self, File, Metadata},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const MAX_CSV_BYTES: u64 = 20_000_000;
const MAX_TIMER_SECONDS: u32 = 2_147_483;
const SETTINGS_ERROR: &str = "无法读取或保存外部 CSV 设置。";
const DIRECTORY_ERROR: &str = "无法读取外部 CSV 目录，请检查路径及权限。";
const FILE_ERROR: &str = "无法读取此 CSV，请检查文件和权限。";
const FILE_CHANGED: &str = "CSV 正在更新，等待下次扫描。";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExternalCsvSettings {
    directory: String,
    refresh_seconds: u32,
    time_zone: String,
    intraday_time_basis: String,
}

impl Default for ExternalCsvSettings {
    fn default() -> Self {
        Self {
            directory: String::new(),
            refresh_seconds: 10,
            time_zone: "UTC".into(),
            intraday_time_basis: "bar_open".into(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalCsvFile {
    file_name: String,
    symbol: String,
    revision: String,
}

#[derive(Serialize)]
pub struct ExternalCsvListing {
    files: Vec<ExternalCsvFile>,
    conflicts: Vec<String>,
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    crate::platform::app_directory(&app)
        .map(|path| path.join("external-csv-feed.json"))
        .map_err(|_| SETTINGS_ERROR.into())
}

fn load_settings(path: &Path) -> Result<ExternalCsvSettings, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| SETTINGS_ERROR.into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(ExternalCsvSettings::default()),
        Err(_) => Err(SETTINGS_ERROR.into()),
    }
}

fn save_settings(path: &Path, settings: &ExternalCsvSettings) -> Result<(), String> {
    let parent = path.parent().ok_or(SETTINGS_ERROR)?;
    fs::create_dir_all(parent).map_err(|_| SETTINGS_ERROR)?;
    let mut staging = tempfile::NamedTempFile::new_in(parent).map_err(|_| SETTINGS_ERROR)?;
    let value = serde_json::to_vec(settings).map_err(|_| SETTINGS_ERROR)?;
    staging.write_all(&value).map_err(|_| SETTINGS_ERROR)?;
    staging.as_file().sync_all().map_err(|_| SETTINGS_ERROR)?;
    staging.persist(path).map_err(|_| SETTINGS_ERROR)?;
    Ok(())
}

fn canonical_directory(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err("请输入外部 CSV 目录的绝对路径。".into());
    }
    let canonical = path.canonicalize().map_err(|_| DIRECTORY_ERROR)?;
    if !canonical.is_dir() {
        return Err(DIRECTORY_ERROR.into());
    }
    Ok(canonical)
}

fn current_directory(settings: &Path, expected: &str) -> Result<PathBuf, String> {
    let configured = load_settings(settings)?.directory;
    if configured.is_empty() || configured != expected {
        return Err("外部 CSV 目录已变更，请刷新后重试。".into());
    }
    let root = canonical_directory(Path::new(expected))?;
    if root != Path::new(expected) {
        return Err(DIRECTORY_ERROR.into());
    }
    Ok(root)
}

fn ticker(file_name: &str) -> Option<String> {
    let (stem, extension) = file_name.rsplit_once('.')?;
    if !extension.eq_ignore_ascii_case("csv") || stem.len() > 40 {
        return None;
    }
    let code = stem.strip_prefix('.').unwrap_or(stem);
    if !code
        .as_bytes()
        .first()
        .is_some_and(u8::is_ascii_alphanumeric)
        || !code
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_'))
    {
        return None;
    }
    Some(stem.to_ascii_uppercase())
}

fn revision(metadata: &Metadata) -> Result<String, String> {
    let modified = metadata.modified().map_err(|_| FILE_ERROR)?;
    let nanos = modified
        .duration_since(UNIX_EPOCH)
        .map_err(|_| FILE_ERROR)?
        .as_nanos();
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(format!(
            "{}:{}:{}:{}",
            metadata.dev(),
            metadata.ino(),
            metadata.len(),
            nanos
        ))
    }
    #[cfg(not(unix))]
    Ok(format!("{}:{}", metadata.len(), nanos))
}

fn scan(directory: &Path) -> Result<ExternalCsvListing, String> {
    let mut symbols: BTreeMap<String, Option<ExternalCsvFile>> = BTreeMap::new();
    for entry in fs::read_dir(directory).map_err(|_| DIRECTORY_ERROR)? {
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => continue,
        };
        let Ok(file_name) = entry.file_name().into_string() else {
            continue;
        };
        let Some(symbol) = ticker(&file_name) else {
            continue;
        };
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if !kind.is_file() {
            continue;
        }
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        let Ok(revision) = revision(&metadata) else {
            continue;
        };
        symbols
            .entry(symbol.clone())
            .and_modify(|item| *item = None)
            .or_insert(Some(ExternalCsvFile {
                file_name,
                symbol,
                revision,
            }));
    }
    let mut listing = ExternalCsvListing {
        files: Vec::new(),
        conflicts: Vec::new(),
    };
    for (symbol, entry) in symbols {
        match entry {
            Some(entry) => listing.files.push(entry),
            None => listing.conflicts.push(symbol),
        }
    }
    Ok(listing)
}

fn read_csv(directory: &Path, file_name: &str, expected_revision: &str) -> Result<String, String> {
    if ticker(file_name).is_none() {
        return Err(FILE_ERROR.into());
    }
    let path = directory.join(file_name);
    let before = fs::symlink_metadata(&path).map_err(|_| FILE_ERROR)?;
    if !before.is_file() || path.canonicalize().map_err(|_| FILE_ERROR)?.parent() != Some(directory)
    {
        return Err(FILE_ERROR.into());
    }
    if revision(&before)? != expected_revision {
        return Err(FILE_CHANGED.into());
    }
    if before.len() > MAX_CSV_BYTES {
        return Err("外部 CSV 单个文件不得超过 20 MB。".into());
    }
    let file = File::open(&path).map_err(|_| FILE_ERROR)?;
    let opened = file.metadata().map_err(|_| FILE_ERROR)?;
    if !opened.is_file() || revision(&opened)? != expected_revision {
        return Err(FILE_CHANGED.into());
    }
    let mut bytes = Vec::new();
    (&file)
        .take(MAX_CSV_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| FILE_ERROR)?;
    let after = fs::symlink_metadata(&path).map_err(|_| FILE_CHANGED)?;
    if bytes.len() as u64 > MAX_CSV_BYTES
        || !after.is_file()
        || revision(&after)? != expected_revision
    {
        return Err(FILE_CHANGED.into());
    }
    String::from_utf8(bytes).map_err(|_| "请将外部 CSV 保存为 UTF-8。".into())
}

#[tauri::command]
pub async fn get_external_csv_settings(app: AppHandle) -> Result<ExternalCsvSettings, String> {
    let path = settings_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || load_settings(&path))
        .await
        .map_err(|_| SETTINGS_ERROR)?
}

#[tauri::command]
pub async fn set_external_csv_settings(
    app: AppHandle,
    mut settings: ExternalCsvSettings,
) -> Result<ExternalCsvSettings, String> {
    if !(1..=MAX_TIMER_SECONDS).contains(&settings.refresh_seconds) {
        return Err("加载间隔须为正整数秒。".into());
    }
    if !matches!(
        settings.time_zone.as_str(),
        "UTC" | "America/New_York" | "Asia/Shanghai" | "Asia/Hong_Kong" | "Asia/Singapore"
    ) || !matches!(
        settings.intraday_time_basis.as_str(),
        "bar_open" | "bar_close"
    ) {
        return Err("请选择外部 CSV 的时区及日内时间口径。".into());
    }
    settings.directory = settings.directory.trim().to_string();
    let storage = settings_path(&app)?;
    let requested = match settings.directory.strip_prefix("~/") {
        Some(relative) => app
            .path()
            .home_dir()
            .map_err(|_| DIRECTORY_ERROR)?
            .join(relative),
        None => PathBuf::from(&settings.directory),
    };
    tauri::async_runtime::spawn_blocking(move || {
        if !settings.directory.is_empty() {
            let canonical = canonical_directory(&requested)?;
            settings.directory = canonical.to_str().ok_or(DIRECTORY_ERROR)?.to_string();
        }
        save_settings(&storage, &settings)?;
        Ok(settings)
    })
    .await
    .map_err(|_| SETTINGS_ERROR)?
}

#[tauri::command]
pub async fn list_external_csv_files(
    app: AppHandle,
    expected_directory: String,
) -> Result<ExternalCsvListing, String> {
    let path = settings_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        scan(&current_directory(&path, &expected_directory)?)
    })
    .await
    .map_err(|_| DIRECTORY_ERROR)?
}

#[tauri::command]
pub async fn read_external_csv_file(
    app: AppHandle,
    expected_directory: String,
    file_name: String,
    revision: String,
) -> Result<String, String> {
    let path = settings_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        read_csv(
            &current_directory(&path, &expected_directory)?,
            &file_name,
            &revision,
        )
    })
    .await
    .map_err(|_| FILE_ERROR)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn feed_restricts_files_and_checks_revisions() {
        let root = tempfile::tempdir().unwrap();
        let directory = canonical_directory(root.path()).unwrap();
        let stock = directory.join("AAPL.US.csv");
        fs::write(&stock, "test\n").unwrap();
        fs::write(directory.join("not a stock.csv"), "excluded").unwrap();
        fs::create_dir(directory.join("MSFT.US.csv")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&stock, directory.join("META.US.csv")).unwrap();
        let listing = scan(&directory).unwrap();
        assert_eq!(listing.files.len(), 1);
        let file = &listing.files[0];
        assert_eq!(file.symbol, "AAPL.US");
        assert_eq!(
            read_csv(&directory, &file.file_name, &file.revision).unwrap(),
            "test\n"
        );
        assert!(read_csv(&directory, "../AAPL.US.csv", &file.revision).is_err());
        #[cfg(unix)]
        assert!(read_csv(&directory, "META.US.csv", &file.revision).is_err());
        fs::write(&stock, "second update\n").unwrap();
        assert_eq!(
            read_csv(&directory, &file.file_name, &file.revision).unwrap_err(),
            FILE_CHANGED
        );
    }

    #[test]
    fn feed_persists_only_the_configured_directory() {
        let root = tempfile::tempdir().unwrap();
        let directory = canonical_directory(root.path()).unwrap();
        let path = directory.join("store/settings.json");
        assert!(load_settings(&path).unwrap().directory.is_empty());
        let settings = ExternalCsvSettings {
            directory: directory.to_str().unwrap().to_string(),
            refresh_seconds: 2,
            ..Default::default()
        };
        save_settings(&path, &settings).unwrap();
        assert_eq!(load_settings(&path).unwrap().refresh_seconds, 2);
        assert_eq!(
            current_directory(&path, &settings.directory).unwrap(),
            directory
        );
        assert!(current_directory(&path, "/tmp").is_err());
    }
}
