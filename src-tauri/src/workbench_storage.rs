use std::{collections::BTreeMap, fs, path::{Path, PathBuf}};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const CACHE_NAMES: &[&str] = &[
    "market.sqlite3", "market-forward.sqlite3", "symbols.sqlite3", "chart-company-events.sqlite3",
    crate::stock_data::Source::TENCENT_HISTORY_FILE, crate::stock_data::Source::YAHOO_HISTORY_FILE,
];
const USER_NAMES: &[&str] = &["scripts.sqlite3", "symbol-notes.sqlite3", "alerts.sqlite3"];
const BACKUP_LIMIT: usize = 8 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchStorage {
    cache_bytes: u64,
    user_bytes: u64,
    research_bytes: u64,
}

fn app_directory(app: &AppHandle) -> Result<PathBuf, String> {
    crate::platform::app_directory(&app).map_err(|_| "无法定位工作台数据目录。".to_owned())
}

fn size(path: &Path) -> u64 {
    let Ok(info) = fs::symlink_metadata(path) else { return 0 };
    if info.is_file() {
        return info.len();
    }
    if !info.is_dir() {
        return 0;
    }
    fs::read_dir(path).into_iter().flatten().filter_map(Result::ok)
        .fold(0_u64, |total, entry| total.saturating_add(size(&entry.path())))
}

fn database_bytes(root: &Path, names: &[&str]) -> u64 {
    names.iter().flat_map(|name| ["", "-wal", "-shm"].map(|suffix| root.join(format!("{name}{suffix}"))))
        .fold(0_u64, |total, file| total.saturating_add(size(&file)))
}

#[tauri::command]
pub async fn read_workbench_storage(app: AppHandle) -> Result<WorkbenchStorage, String> {
    let root = app_directory(&app)?;
    tauri::async_runtime::spawn_blocking(move || WorkbenchStorage {
        cache_bytes: database_bytes(&root, CACHE_NAMES),
        user_bytes: database_bytes(&root, USER_NAMES),
        research_bytes: size(&root.join("research")),
    }).await.map_err(|_| "无法读取工作台存储用量。".into())
}

#[tauri::command]
pub async fn open_workbench_data(app: AppHandle) -> Result<(), String> {
    let path = app_directory(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        fs::create_dir_all(&path).map_err(|_| "无法创建工作台数据目录。")?;
        crate::platform::open_item(path.as_os_str()).map_err(|_| "无法打开工作台数据目录。".to_owned())
    }).await.map_err(|_| "无法打开工作台数据目录。")?
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Backup {
    version: u32,
    values: BTreeMap<String, String>,
}

fn valid_backup(contents: &str) -> bool {
    if contents.len() > BACKUP_LIMIT { return false; }
    let Ok(backup) = serde_json::from_str::<Backup>(contents) else { return false };
    let Ok(allowed) = serde_json::from_str::<BTreeMap<String, String>>(include_str!("../../src/portable-preference-keys.json")) else { return false };
    backup.version == 1 && backup.values.keys().all(|key| allowed.contains_key(key))
}

#[tauri::command]
pub async fn save_workbench_preferences_backup(app: AppHandle, contents: String) -> Result<String, String> {
    if !valid_backup(&contents) { return Err("工作区备份格式或大小无效。".into()); }
    let dir = app.path().download_dir().map_err(|_| "找不到下载目录。")?;
    tauri::async_runtime::spawn_blocking(move || {
        crate::chart_export::save_in_downloads(&dir, "workbench-settings", "json", contents.as_bytes())
            .map_err(|_| "无法保存工作区备份。".to_owned())
    }).await.map_err(|_| "无法保存工作区备份。")?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_only_accepts_portable_settings() {
        assert!(valid_backup(r#"{"version":1,"values":{"language":"en"}}"#));
        assert!(!valid_backup(r#"{"version":1,"values":{"nativeCredentials":"fixture"}}"#));
        assert!(!valid_backup(r#"{"version":2,"values":{}}"#));
    }
}
