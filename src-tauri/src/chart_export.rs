use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::Path,
};

use tauri::{AppHandle, Manager};

const MAX_EXPORT_BYTES: usize = 20 * 1024 * 1024;
const MAX_WATCHLIST_EXPORT_BYTES: usize = 64 * 1024;

fn export_stem<'a>(name: &'a str, bytes: &[u8]) -> Option<(&'a str, &'a str)> {
    if name.len() > 112
        || !name.starts_with("workbench-chart-")
        || !name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.'))
    {
        return None;
    }
    let (stem, extension) = name.rsplit_once('.')?;
    let valid = match extension {
        "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "csv" => std::str::from_utf8(bytes).is_ok(),
        _ => false,
    };
    valid.then_some((stem, extension))
}

pub(crate) fn save_in_downloads(dir: &Path, stem: &str, extension: &str, bytes: &[u8]) -> io::Result<String> {
    for index in 0..1000 {
        let name = if index == 0 {
            format!("{stem}.{extension}")
        } else {
            format!("{stem}-{index}.{extension}")
        };
        let path = dir.join(&name);
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                if let Err(error) = file.write_all(bytes) {
                    drop(file);
                    let _ = fs::remove_file(path);
                    return Err(error);
                }
                return Ok(name);
            }
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "Too many matching exports",
    ))
}

#[tauri::command]
pub async fn save_chart_export(
    app: AppHandle,
    name: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    if bytes.is_empty() || bytes.len() > MAX_EXPORT_BYTES {
        return Err("导出文件为空或超过 20 MiB。".into());
    }
    let downloads = app.path().download_dir().map_err(|_| "找不到下载目录。")?;
    tauri::async_runtime::spawn_blocking(move || {
        let (stem, extension) = export_stem(&name, &bytes).ok_or("导出文件名或格式无效。")?;
        save_in_downloads(&downloads, stem, extension, &bytes).map_err(|_| "无法写入下载目录。")
    })
    .await
    .map_err(|_| "保存图表导出文件失败。")?
    .map_err(String::from)
}

#[tauri::command]
pub async fn save_watchlist_export(app: AppHandle, text: String) -> Result<String, String> {
    if text.is_empty() || text.len() > MAX_WATCHLIST_EXPORT_BYTES || text.contains('\0') {
        return Err("watchlistExportInvalid".into());
    }
    let downloads = app.path().download_dir().map_err(|_| "watchlistExportUnavailable")?;
    tauri::async_runtime::spawn_blocking(move || {
        save_in_downloads(&downloads, "workbench-watchlist", "txt", text.as_bytes())
            .map_err(|_| "watchlistExportUnavailable".to_owned())
    })
    .await
    .map_err(|_| "watchlistExportUnavailable")?
}
